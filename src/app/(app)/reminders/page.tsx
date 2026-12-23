import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { listResourceOptions } from "@/features/library/queries";
import { RemindersView } from "@/features/reminders/reminders-view";
import { listReminders } from "@/features/reminders/queries";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = {
  title: "Reminders",
};

export default async function RemindersPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const [remindersResult, optionsResult] = await Promise.allSettled([
    listReminders({ bucket: "upcoming" }, 0, 50),
    listResourceOptions(100),
  ]);

  const initial =
    remindersResult.status === "fulfilled"
      ? remindersResult.value
      : {
          reminders: [] as Awaited<ReturnType<typeof listReminders>>["reminders"],
          total: 0,
          counts: { upcoming: 0, overdue: 0, completed: 0 },
        };
  const resourceOptions = optionsResult.status === "fulfilled" ? optionsResult.value : [];

  return <RemindersView initial={initial} resourceOptions={resourceOptions} />;
}
