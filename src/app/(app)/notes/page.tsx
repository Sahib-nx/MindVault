import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { NotesView } from "@/features/notes/notes-view";
import { listNotes } from "@/features/notes/queries";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Notes",
};

export default async function NotesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  let initialNotes: Awaited<ReturnType<typeof listNotes>> = { notes: [], total: 0 };
  try {
    initialNotes = await listNotes({ sort: "updated" }, 0, 20);
  } catch {
    // The Phase 7 migration may not be applied yet; the view shows an empty state.
  }

  return <NotesView initialNotes={initialNotes.notes} initialTotal={initialNotes.total} />;
}
