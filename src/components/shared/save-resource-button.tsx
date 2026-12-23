"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLibrary } from "@/features/library/library-provider";

interface SaveResourceButtonProps {
  label?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
  className?: string;
  collectionId?: string | null;
}

/** Opens the Save resource dialog. Used by server-rendered page headers. */
export function SaveResourceButton({
  label = "Save resource",
  variant = "default",
  size = "default",
  className,
  collectionId = null,
}: SaveResourceButtonProps) {
  const { openSaveDialog } = useLibrary();
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      onClick={() => openSaveDialog(collectionId)}
    >
      <Plus />
      {label}
    </Button>
  );
}
