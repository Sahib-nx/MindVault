"use client";

import { renderMarkdownToHtml } from "@/lib/markdown";
import { cn } from "@/lib/utils";

/**
 * Renders a note body with the safe Markdown subset.
 * All HTML is escaped before formatting, so stored text cannot inject markup.
 */
export function MarkdownContent({ value, className }: { value: string; className?: string }) {
  if (!value.trim()) {
    return <p className="text-muted-foreground text-sm">No content yet.</p>;
  }

  return (
    <div
      className={cn(
        "text-sm leading-relaxed",
        "[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:tracking-tight",
        "[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold",
        "[&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:text-base [&_h3]:font-semibold",
        "[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5",
        "[&_blockquote]:border-primary/40 [&_blockquote]:text-muted-foreground [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_li]:my-0.5",
        "[&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.85em]",
        "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(value) }}
    />
  );
}
