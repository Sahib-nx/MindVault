import "server-only";

import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";

import { isIpLiteral, isPublicIpAddress } from "@/lib/capture/extract-core";
import { extractUrlMetadata, lookupAllAddresses } from "@/lib/capture/extractor";
import {
  discoverAndFetchThumbnail,
  type ThumbnailBinaryRequest,
  type ThumbnailBinaryResponse,
  type ThumbnailFetchOutcome,
} from "@/lib/thumbnails/fetch-core";

const USER_AGENT = "MindVaultThumbnailBot/1.0 (+safe preview caching; no scripts)";

function makeError(code: string): NodeJS.ErrnoException {
  const error = new Error(code) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

/**
 * DNS pinning lookup: validates every resolved address is publicly routable
 * right before opening the socket, preventing DNS rebinding attacks.
 */
const safeImageLookup: LookupFunction = (hostname, options, callback) => {
  void lookupAllAddresses(hostname)
    .then((addresses) => {
      if (addresses.length === 0 || addresses.some((entry) => !isPublicIpAddress(entry.address))) {
        callback(makeError("blocked_url"), "", 4);
        return;
      }
      const wantsAll =
        typeof options === "object" && options !== null && "all" in options && options.all;
      if (wantsAll) {
        callback(
          null,
          addresses.map((entry) => ({ address: entry.address, family: entry.family })) as never,
        );
        return;
      }
      callback(null, addresses[0].address, addresses[0].family);
    })
    .catch((error: unknown) => {
      const err = error instanceof Error ? error : new Error("dns_error");
      callback(err, "", 4);
    });
};

function normalizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    result[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return result;
}

function requestBinary(request: ThumbnailBinaryRequest): Promise<ThumbnailBinaryResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      fn();
    };

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      reject(makeError("blocked_url"));
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      reject(makeError("blocked_url"));
      return;
    }

    const host = url.hostname.replace(/^\[|\]$/g, "");
    const options: https.RequestOptions = {
      protocol: url.protocol,
      hostname: host,
      port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "image/webp,image/avif,image/jpeg,image/png,image/gif;q=0.8,*/*;q=0.1",
        "Accept-Encoding": "identity",
        Connection: "close",
      },
      lookup: safeImageLookup,
      ...(url.protocol === "https:" && !isIpLiteral(host) ? { servername: host } : {}),
    };

    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(options, (res) => {
      const status = res.statusCode ?? 0;
      const headers = normalizeHeaders(res.headers);
      const declaredLength = Number(headers["content-length"] ?? "");
      if (
        status >= 200 &&
        status < 300 &&
        Number.isFinite(declaredLength) &&
        declaredLength > request.maxBytes
      ) {
        res.resume();
        req.destroy(makeError("too_large"));
        finish(() => reject(makeError("too_large")));
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        finish(() => resolve({ status, headers, body: new Uint8Array(0) }));
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer | string) => {
        const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += buffer.length;
        if (total > request.maxBytes) {
          res.destroy();
          req.destroy();
          finish(() => reject(makeError("too_large")));
          return;
        }
        chunks.push(buffer);
      });
      res.on("end", () => {
        const combined = Buffer.concat(chunks);
        finish(() => resolve({ status, headers, body: combined }));
      });
      res.on("error", (error) => {
        finish(() => reject(error));
      });
    });

    const deadline = setTimeout(() => {
      req.destroy(makeError("timeout"));
      finish(() => reject(makeError("timeout")));
    }, request.timeoutMs);

    req.on("error", (error) => {
      finish(() => reject(error));
    });
    req.end();
  });
}

/**
 * Discovers and safely downloads a Level 1 thumbnail for a resource URL.
 * Never throws; returns a typed outcome for the background worker.
 */
export async function fetchThumbnailForUrl(rawUrl: string): Promise<ThumbnailFetchOutcome> {
  try {
    return await discoverAndFetchThumbnail(rawUrl, {
      lookupAll: lookupAllAddresses,
      fetchBinary: requestBinary,
      extractMetadata: extractUrlMetadata,
    });
  } catch {
    return { status: "failed", errorCode: "network_error", retryable: true };
  }
}
