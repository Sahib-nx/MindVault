"use client";

import * as React from "react";
import { Loader2, Plus, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { createReminderAction, updateReminderAction } from "@/features/reminders/actions";
import type { Reminder } from "@/features/reminders/queries";
import type { ResourceOption } from "@/features/highlights/highlight-dialog";
import { detectTimeZone, isoToZonedLocalInput, zonedLocalToIso } from "@/lib/reminder-time";

export function ReminderDialog({
  open,
  onOpenChange,
  reminder,
  resourceId,
  resourceOptions,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reminder?: Reminder | null;
  resourceId?: string;
  resourceOptions?: ResourceOption[];
  onSaved?: (reminder: Reminder) => void;
}) {
  const editing = Boolean(reminder);
  const [title, setTitle] = React.useState(reminder?.title ?? "");
  const [description, setDescription] = React.useState(reminder?.description ?? "");
  const [localTime, setLocalTime] = React.useState("");
  const [timezone, setTimezone] = React.useState(reminder?.timezone ?? "UTC");
  const [selectedResource, setSelectedResource] = React.useState(
    reminder?.resourceId ?? resourceId ?? resourceOptions?.[0]?.id ?? "",
  );
  const [pending, setPending] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  React.useEffect(() => {
    if (!open) return;
    const zone = reminder?.timezone ?? detectTimeZone();
    setTitle(reminder?.title ?? "");
    setDescription(reminder?.description ?? "");
    setTimezone(zone);
    setLocalTime(
      reminder
        ? isoToZonedLocalInput(reminder.scheduledAt, zone)
        : isoToZonedLocalInput(new Date().toISOString(), zone),
    );
    setSelectedResource(reminder?.resourceId ?? resourceId ?? resourceOptions?.[0]?.id ?? "");
    setFormError(null);
  }, [open, reminder, resourceId, resourceOptions]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const submit = async () => {
    setFormError(null);
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError("Give the reminder a title.");
      return;
    }
    const targetResource = editing ? reminder?.resourceId : selectedResource;
    if (!targetResource) {
      setFormError("Choose a resource from your library.");
      return;
    }
    const scheduledAt = zonedLocalToIso(localTime, timezone);
    if (!scheduledAt) {
      setFormError("Choose a valid date and time.");
      return;
    }

    setPending(true);
    try {
      const result = reminder
        ? await updateReminderAction({
            id: reminder.id,
            resourceId: targetResource,
            title: cleanTitle,
            description: description.trim(),
            scheduledAt,
            timezone,
          })
        : await createReminderAction({
            resourceId: targetResource,
            title: cleanTitle,
            description: description.trim(),
            scheduledAt,
            timezone,
          });

      if (!result.ok || !result.data) {
        setFormError(result.error ?? "Could not save the reminder.");
        toast.error(result.error ?? "Could not save the reminder.");
        return;
      }
      toast.success(editing ? "Reminder updated" : "Reminder set");
      onSaved?.(result.data);
      onOpenChange(false);
    } catch {
      const message = "Could not save the reminder. Check your connection and try again.";
      setFormError(message);
      toast.error(message);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit reminder" : "New reminder"}</DialogTitle>
          <DialogDescription>
            Reminders appear in MindVault. No email or push notification is sent.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {!editing && !resourceId && resourceOptions && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reminder-resource">Resource</Label>
              <Select
                id="reminder-resource"
                value={selectedResource}
                onChange={(event) => setSelectedResource(event.target.value)}
              >
                {resourceOptions.length === 0 && <option value="">No resources yet</option>}
                {resourceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.title}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reminder-title">Title</Label>
            <Input
              id="reminder-title"
              value={title}
              maxLength={200}
              placeholder="Revisit this chapter"
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reminder-description">
              Details <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="reminder-description"
              rows={2}
              value={description}
              maxLength={2000}
              placeholder="What do you want to do?"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reminder-when">Date and time</Label>
              <Input
                id="reminder-when"
                type="datetime-local"
                value={localTime}
                onChange={(event) => setLocalTime(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reminder-timezone">Timezone</Label>
              <Input
                id="reminder-timezone"
                value={timezone}
                maxLength={64}
                placeholder="Europe/Berlin"
                onChange={(event) => setTimezone(event.target.value)}
              />
            </div>
          </div>

          {formError && (
            <p role="alert" className="text-destructive text-sm font-medium">
              {formError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : editing ? <Save /> : <Plus />}
            {editing ? "Save reminder" : "Set reminder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
