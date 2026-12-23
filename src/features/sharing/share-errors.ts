export const SHARING_NOT_READY_ERROR =
  "Sharing is not available yet. Apply the latest MindVault database migration and try again.";

/**
 * Detects a missing Phase 8 table/function/column so pages keep working
 * without crashing before the migration is applied.
 */
export function isMissingSharingStorageError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const message = (error.message ?? "").toLowerCase();
  if (
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    code === "PGRST204" ||
    code === "PGRST205"
  ) {
    return true;
  }
  return (
    message.includes("resource_shares") &&
    (message.includes("does not exist") || message.includes("schema cache"))
  );
}
