"use client";

import * as React from "react";
import dynamic from "next/dynamic";

import { useLibrary } from "@/features/library/library-provider";

const SaveResourceDialog = dynamic(
  () => import("@/features/library/save-resource-dialog").then((mod) => mod.SaveResourceDialog),
  { ssr: false },
);

const CreateCollectionDialog = dynamic(
  () =>
    import("@/features/collections/create-collection-dialog").then(
      (mod) => mod.CreateCollectionDialog,
    ),
  { ssr: false },
);

/**
 * Lazy-mounts the global Save Resource and Create Collection dialogs on first
 * open so closed dialog form/validation code does not slow hydration on every
 * protected route. Once mounted, dialogs stay mounted so close animations and
 * subsequent opens remain instant.
 */
export function AppDialogs() {
  const { saveDialogOpen, createCollectionOpen } = useLibrary();
  const [mountSave, setMountSave] = React.useState(saveDialogOpen);
  const [mountCollection, setMountCollection] = React.useState(createCollectionOpen);

  if (saveDialogOpen && !mountSave) {
    setMountSave(true);
  }
  if (createCollectionOpen && !mountCollection) {
    setMountCollection(true);
  }

  return (
    <>
      {mountSave && <SaveResourceDialog />}
      {mountCollection && <CreateCollectionDialog />}
    </>
  );
}
