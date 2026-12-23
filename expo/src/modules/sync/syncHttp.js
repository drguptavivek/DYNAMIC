const DEFAULT_TIMEOUT_MS = 90_000;

function syncRequestError(message, code, retryable = false) {
  const error = new Error(message);
  error.code = code;
  error.retryable = retryable;
  return error;
}

/** Bound both response headers and body decoding; never acknowledge a partial body. */
async function requestJson(url, options, fetchImpl, timeoutMs) {
  const parentSignal = options.signal;
  const controller = new AbortController();
  let timer;
  let abort;
  const interrupted = new Promise((_resolve, reject) => {
    abort = () => {
      const error = syncRequestError("Sync was cancelled. Your saved work remains on this device.", "SYNC_ABORTED");
      error.name = "AbortError";
      reject(error);
      controller.abort();
    };
    parentSignal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => {
      reject(syncRequestError("Sync request timed out. Check your connection and sync again; your saved work remains on this device.", "SYNC_TIMEOUT", true));
      controller.abort();
    }, timeoutMs);
  });
  try {
    if (parentSignal?.aborted) abort();
    return await Promise.race([interrupted, (async () => {
      if (parentSignal?.aborted) return interrupted;
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      let payload = null;
      try {
        // Real network responses expose text(); small injected test transports may expose json() only.
        payload = typeof response.text === "function"
          ? JSON.parse(await response.text())
          : await response.json();
        if (response.ok && (!payload || typeof payload !== "object" || Array.isArray(payload))) {
          throw new Error("Missing API response object");
        }
      } catch (error) {
        // Preserve status-driven authentication/server-error handling even if a proxy returns no JSON.
        if (response.ok) {
          throw syncRequestError("The server response was incomplete. Check your connection and sync again; your saved work remains on this device.", "SYNC_INCOMPLETE_RESPONSE", true);
        }
      }
      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText || "",
        headers: response.headers,
        json: async () => payload,
      };
    })()]);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", abort);
  }
}

/** Only idempotent GET reads retry; an uncertain POST must remain queued for normal reconciliation. */
export async function fetchSyncJson(url, options = {}, {
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries,
} = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const retryCount = method === "GET" ? (retries === 0 ? 0 : 1) : 0;
  const deadline = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await requestJson(url, options, fetchImpl, deadline);
    } catch (error) {
      if (options.signal?.aborted || error?.code === "SYNC_ABORTED" || attempt >= retryCount) throw error;
      // HTTP errors return above. Exceptions here are interrupted transport or incomplete JSON reads.
    }
  }
}
