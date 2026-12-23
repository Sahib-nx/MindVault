/**
 * Small, dependency-free Markdown subset renderer for personal notes.
 *
 * Safety model: all text is HTML-escaped FIRST, then formatting is applied.
 * Raw HTML in a note therefore always shows as text and can never execute.
 * Links are limited to http(s) and are attribute-escaped as well.
 *
 * Supported: headings (1-3), bold, italic, inline code, bullet lists,
 * numbered lists, blockquotes, paragraphs and http(s) links.
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

/** Escapes a URL for use in an href and rejects anything that is not http(s). */
export function safeLinkHref(value: string): string | null {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function renderInline(raw: string): string {
  let out = escapeHtml(raw);
  out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_match, label: string, href: string) => {
    const safe = safeLinkHref(href.replace(/&amp;/g, "&"));
    if (!safe) return label;
    return `<a href="${escapeHtml(safe)}" target="_blank" rel="noreferrer noopener">${label}</a>`;
  });
  return out;
}

function isHeading(line: string): RegExpExecArray | null {
  return /^(#{1,3})\s+(.*)$/.exec(line);
}

function isBullet(line: string): RegExpExecArray | null {
  return /^[-*]\s+(.*)$/.exec(line);
}

function isOrdered(line: string): RegExpExecArray | null {
  return /^\d{1,3}\.\s+(.*)$/.exec(line);
}

function isQuote(line: string): RegExpExecArray | null {
  return /^>\s?(.*)$/.exec(line);
}

/**
 * Renders the supported Markdown subset to safe HTML.
 * The output always contains escaped user text, so callers may inject it.
 */
export function renderMarkdownToHtml(markdown: string): string {
  if (typeof markdown !== "string" || !markdown.trim()) return "";

  const normalized = markdown.replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const html: string[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    if (lines.length === 0) continue;

    const heading = isHeading(lines[0]);
    if (heading && lines.length === 1) {
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
      continue;
    }

    if (lines.every((line) => isQuote(line))) {
      const inner = lines
        .map((line) => isQuote(line)?.[1] ?? "")
        .map((line) => renderInline(line))
        .join("<br />");
      html.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    if (lines.every((line) => isBullet(line))) {
      const items = lines
        .map((line) => `<li>${renderInline(isBullet(line)?.[1] ?? "")}</li>`)
        .join("");
      html.push(`<ul>${items}</ul>`);
      continue;
    }

    if (lines.every((line) => isOrdered(line))) {
      const items = lines
        .map((line) => `<li>${renderInline(isOrdered(line)?.[1] ?? "")}</li>`)
        .join("");
      html.push(`<ol>${items}</ol>`);
      continue;
    }

    html.push(`<p>${lines.map((line) => renderInline(line)).join("<br />")}</p>`);
  }

  return html.join("\n");
}

/** Plain-text preview of a note, used in list rows and empty states. */
export function markdownPreview(markdown: string, maxChars = 160): string {
  if (typeof markdown !== "string") return "";
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxChars) return plain;
  return `${plain.slice(0, maxChars - 1).trimEnd()}…`;
}
