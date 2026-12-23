import "server-only";

import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";

import {
  EXTRACTION_MAX_BYTES,
  EXTRACTION_TIMEOUT_MS,
  extractUrlContent,
  isIpLiteral,
  isPublicIpAddress,
  validateResolvedTarget,
  type ExtractionFetchRequest,
  type ExtractionFetchResponse,
  type ExtractionOutcome,
  type LookupAddress,
  type LookupAll,
} from "@/lib/capture/extract-core";

const USER_AGENT = "MindVaultBot/0.9 (+safe metadata extraction; no scripts)";

/** Resolves every address for a hostname; rejects hostnames with no results. */
export const lookupAllAddresses: LookupAll = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  })) satisfies LookupAddress[];
};

function makeBlockedError(code: string): NodeJS.ErrnoException {
  const error = new Error(code) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

/**
 * Custom DNS lookup used at connection time. Every resolved address is
 * validated again and the connection is pinned to a validated address, so a
 * hostname cannot pass the earlier check and then rebind to localhost.
 */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  void lookupAllAddresses(hostname)
    .then((addresses) => {
      if (addresses.length === 0 || addresses.some((entry) => !isPublicIpAddress(entry.address))) {
        callback(makeBlockedError("blocked_url"), "", 4);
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

function requestText(request: ExtractionFetchRequest): Promise<ExtractionFetchResponse> {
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
      reject(makeBlockedError("blocked_url"));
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      reject(makeBlockedError("blocked_url"));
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
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
        "Accept-Encoding": "identity",
        "Accept-Language": "en-US,en;q=0.5",
        Connection: "close",
      },
      lookup: safeLookup,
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
        req.destroy(makeBlockedError("too_large"));
        finish(() => reject(makeBlockedError("too_large")));
        return;
      }

      if (status < 200 || status >= 300) {
        res.resume();
        finish(() => resolve({ status, headers, body: "" }));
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
          finish(() => reject(makeBlockedError("too_large")));
          return;
        }
        chunks.push(buffer);
      });
      res.on("end", () => {
        const body = Buffer.concat(chunks)
          .toString("utf8")
          .replace(/^\uFEFF/, "");
        finish(() => resolve({ status, headers, body }));
      });
      res.on("error", (error) => {
        finish(() => reject(error));
      });
    });

    const deadline = setTimeout(() => {
      req.destroy(makeBlockedError("timeout"));
      finish(() => reject(makeBlockedError("timeout")));
    }, request.timeoutMs);

    req.on("error", (error) => {
      finish(() => reject(error));
    });
    req.end();
  });
}

/**
 * Extracts safe, readable metadata for a saved URL. Network errors, blocked
 * targets and unsupported platforms are returned as safe codes and never throw.
 */
export async function extractUrlMetadata(rawUrl: string): Promise<ExtractionOutcome> {
  return extractUrlContent(rawUrl, {
    lookupAll: lookupAllAddresses,
    fetchText: requestText,
  });
}

/** Test helper: confirms a URL resolves only to public addresses. */
export async function assertPublicTarget(rawUrl: string): Promise<boolean> {
  const result = await validateResolvedTarget(rawUrl, lookupAllAddresses);
  return result.ok;
}

export { EXTRACTION_MAX_BYTES, EXTRACTION_TIMEOUT_MS };
