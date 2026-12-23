/**
 * Small client-side request helpers with explicit timeouts.
 *
 * Each caller picks its own timeout because operations differ: a library
 * fetch, an Ask answer and a save are not equally slow. A timed-out request
 * always rejects with RequestTimeoutError so the UI can show a clear message
 * and a retry action instead of an endless loading state.
 */

export class RequestTimeoutError extends Error {
  constructor(message = "The request took too long. Check your connection and try again.") {
    super(message);
    this.name = "RequestTimeoutError";
  }
}

function errorName(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === "string" ? name : null;
  }
  return null;
}

/** True when a request was cancelled by the caller (or the component unmounted). */
export function isAbortError(error: unknown): boolean {
  return errorName(error) === "AbortError";
}

/** True when a request hit its timeout, either from fetchWithTimeout or withTimeout. */
export function isTimeoutError(error: unknown): boolean {
  return error instanceof RequestTimeoutError || errorName(error) === "TimeoutError";
}

type FetchLike = typeof fetch;

interface FetchWithTimeoutOptions {
  timeoutMs: number;
  /** Optional caller signal (for example from an unmount or Stop button). */
  signal?: AbortSignal | null;
  /** Injectable fetch for tests; defaults to the global fetch. */
  fetchImpl?: FetchLike;
}

/**
 * fetch() with a hard timeout. An external abort is rethrown as-is so callers
 * can tell "the user stopped it" from "the network did not answer in time".
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  { timeoutMs, signal, fetchImpl }: FetchWithTimeoutOptions,
): Promise<Response> {
  const doFetch = fetchImpl ?? fetch;
  const controller = new AbortController();
  const externalSignal = signal ?? init.signal ?? null;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw typeof DOMException !== "undefined"
        ? new DOMException("The operation was aborted.", "AbortError")
        : Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    return await doFetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new RequestTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * Bounds a promise (for example a server action) that has no AbortSignal.
 * The underlying work is not cancelled; its result is just no longer awaited.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message?: string,
): Promise<T> {
  // Mark the losing promise as handled so a late rejection is not unhandled.
  promise.then(
    () => undefined,
    () => undefined,
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RequestTimeoutError(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
