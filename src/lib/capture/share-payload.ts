import { extractFirstUrl, sharedTextWithoutUrl } from "@/lib/capture/extract-core";

export interface RawSharePayload {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}

export interface ParsedSharePayload {
  url: string | null;
  title: string | undefined;
  description: string | undefined;
}

const SHORTCODE_ONLY_RE = /^[A-Za-z0-9_-]{6,20}$/;

function isBareShortcodeOrHost(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^(?:www\.)?(?:instagram\.com|youtube\.com|youtu\.be|m\.youtube\.com)$/i.test(trimmed)) {
    return true;
  }
  return !/\s/.test(trimmed) && SHORTCODE_ONLY_RE.test(trimmed);
}

/**
 * Parses Android/iOS/browser PWA share payloads deterministically without
 * mistaking combined "Title https://..." strings or bare shortcodes for
 * manually locked descriptions.
 */
export function parseSharePayload(input: RawSharePayload): ParsedSharePayload {
  const rawTitle = (input.title ?? "").trim().slice(0, 500);
  const rawText = (input.text ?? "").trim().slice(0, 5000);
  const rawUrl = (input.url ?? "").trim().slice(0, 2048);

  const url = extractFirstUrl(rawUrl) ?? extractFirstUrl(rawText) ?? extractFirstUrl(rawTitle);
  if (!url) {
    return { url: null, title: undefined, description: undefined };
  }

  let title = sharedTextWithoutUrl(rawTitle, url).slice(0, 500).trim() || undefined;
  if (title && isBareShortcodeOrHost(title)) {
    title = undefined;
  }

  let leftover = sharedTextWithoutUrl(rawText, url).slice(0, 5000).trim();
  if (!leftover || leftover === title || leftover === url || isBareShortcodeOrHost(leftover)) {
    leftover = "";
  }

  // If the share intent omitted `title` and sent a short single-line label
  // alongside the URL in `text` (e.g. "Great video https://youtu.be/..."),
  // treat that as the title rather than locking it as a description.
  if (!title && leftover) {
    const isShortTitleLike =
      !leftover.includes("\n") && leftover.length <= 120 && !/[.!?]\s+\S/.test(leftover);
    if (isShortTitleLike) {
      title = leftover;
      leftover = "";
    }
  }

  return {
    url,
    title,
    description: leftover || undefined,
  };
}
