"use client";

import * as React from "react";
import { Search, X } from "lucide-react";

import { cn } from "@/lib/utils";

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Called when the user presses Enter. */
  onSubmit?: () => void;
  size?: "default" | "lg";
  autoFocus?: boolean;
  id?: string;
  className?: string;
}

/** Large, accessible search input with a clear button. */
export function SearchField({
  value,
  onChange,
  placeholder = "Search your library…",
  onSubmit,
  size = "default",
  autoFocus = false,
  id = "search-field",
  className,
}: SearchFieldProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className={cn("relative flex w-full items-center", className)}>
      <Search
        className={cn(
          "text-muted-foreground pointer-events-none absolute left-3.5",
          size === "lg" ? "size-[18px]" : "size-4",
        )}
        aria-hidden
      />
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="search"
        value={value}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onSubmit) {
            event.preventDefault();
            onSubmit();
          }
          if (event.key === "Escape" && value) {
            onChange("");
          }
        }}
        placeholder={placeholder}
        className={cn(
          "border-input bg-card text-foreground placeholder:text-muted-foreground/75 focus-visible:border-ring focus-visible:ring-ring/30 w-full rounded-xl border pr-11 pl-10 shadow-xs transition-[border-color,box-shadow] outline-none focus-visible:ring-2 [&::-webkit-search-cancel-button]:hidden",
          size === "lg" ? "h-12 text-[15px]" : "h-10 text-sm",
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
          className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute right-1 inline-flex size-10 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none sm:right-2.5 sm:size-7"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
