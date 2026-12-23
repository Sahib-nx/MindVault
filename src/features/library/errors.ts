/** Safe user-facing messages for database and action errors. */
export function mapDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
) {
  const code = error?.code ?? "";
  const message = (error?.message ?? "").toLowerCase();

  if (
    message.includes("failed to fetch") ||
    message.includes("network") ||
    message.includes("fetch failed") ||
    code === "PGRST000" ||
    code === "PGRST001"
  ) {
    return "Could not reach the library service. Check your connection and try again.";
  }
  if (
    code === "42501" ||
    message.includes("row-level security") ||
    message.includes("permission denied")
  ) {
    return "You do not have permission to change this item.";
  }
  if (code === "23505") {
    return "That item already exists in your library.";
  }
  if (code === "23514") {
    if (message.includes("cycle")) {
      return "A collection cannot be placed inside one of its own sub-collections.";
    }
    if (message.includes("own parent")) {
      return "A collection cannot be its own parent.";
    }
    return "One of the values is not allowed.";
  }
  if (code === "23503") {
    return "The linked item was not found in your library.";
  }
  if (code === "PGRST116") {
    return "The item was not found in your library.";
  }
  if (code === "22P02" || code === "22001") {
    return "The request contained an invalid value.";
  }
  return "Something went wrong. Try again.";
}

export const SESSION_ERROR = "Your session has ended. Sign in again and retry.";
export const GENERIC_ACTION_ERROR = "Something went wrong. Try again.";
