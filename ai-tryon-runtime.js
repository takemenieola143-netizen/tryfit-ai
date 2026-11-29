// Runtime helpers for the public FASHN Gradio submission flow.
// These helpers do not contact the Space or spend GPU quota.
export const DEFAULT_FASHN_TIMEOUT_MS = 10 * 60 * 1000;

export function formatSpaceStatusMessage(state) {
  if (!state || typeof state !== "object") return null;

  const status = state.status;
  if (status === "sleeping") return "Waking the free FASHN GPU…";
  if (status === "building") return "The public FASHN demo is starting. This can take a little while…";
  if (status === "running") return "The public FASHN demo is online; checking its API…";
  if (status === "stopped") {
    return "The public FASHN demo is stopped. Try again later or open the official demo.";
  }

  if (status === "error" || status === "space_error") {
    const detail = typeof state.detail === "string" && state.detail.trim()
      ? ` (${state.detail.trim().slice(0, 80)})`
      : "";
    const message = typeof state.message === "string" && state.message.trim()
      ? ` ${state.message.trim().slice(0, 180)}`
      : "";
    return `The public FASHN demo reported a startup error${detail}.${message}`;
  }

  return null;
}

export async function collectFashnSubmission(
  submission,
  onEvent = () => {},
  timeoutMs = DEFAULT_FASHN_TIMEOUT_MS
) {
  if (!submission || typeof submission[Symbol.asyncIterator] !== "function") {
    throw new TypeError("The FASHN submission did not provide an async iterator.");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("The FASHN request timeout must be a positive finite number.");
  }

  const iterator = submission[Symbol.asyncIterator]();
  if (!iterator || typeof iterator.next !== "function") {
    throw new TypeError("The FASHN submission returned an invalid async iterator.");
  }

  let timer;
  const consume = (async () => {
    let outputData;
    while (true) {
      const next = await iterator.next();
      if (next.done) return outputData;

      const event = next.value;
      if (event?.type === "status" && event.stage === "error") {
        throw new Error(event.message || "The FASHN GPU request failed.");
      }
      if (typeof onEvent === "function") onEvent(event);
      if (event?.type === "data") outputData = event.data;
    }
  })();

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try {
        const cancellation = submission.cancel?.();
        if (cancellation && typeof cancellation.catch === "function") {
          cancellation.catch(() => {});
        }
      } catch {
        // Cancellation is best-effort; the timeout still releases the UI.
      }

      try {
        const returned = iterator.return?.();
        if (returned && typeof returned.catch === "function") returned.catch(() => {});
      } catch {
        // Some async iterators do not support early return.
      }

      const minutes = Math.max(1, Math.ceil(timeoutMs / 60000));
      reject(new Error(
        `The public FASHN queue did not finish within ${minutes} minute(s). The request was cancelled; try again later.`
      ));
    }, timeoutMs);
  });

  try {
    return await Promise.race([consume, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}


export function formatGenerationError(error) {
  const message = String(error?.message || error || "Unknown error");
  if (/quota|exceeded|daily|rate.?limit/i.test(message)) {
    return "The free Hugging Face GPU allowance may be used up. Try again after its quota resets.";
  }
  if (/currently busy|queue full|temporarily unavailable/i.test(message)) {
    return "The shared free FASHN demo is busy. Wait briefly and try again; no result was returned.";
  }
  if (/did not finish within|timed out/i.test(message)) {
    return "The shared free GPU queue took too long. TryFit cancelled the request; wait and try again or open the official demo.";
  }
  if (/queue|timeout|503|starting|sleep|waking/i.test(message)) {
    return "The free GPU is waking up or busy. Wait a little and try once more.";
  }
  if (/network|fetch|cors|failed to connect|load failed/i.test(message)) {
    return "Could not connect to the public FASHN demo. Check your connection or open the demo directly.";
  }
  return "Generation failed: " + message.slice(0, 220);
}


export function shouldUseFashnMirror(error) {
  const message = String(error?.message || error || "");
  // Only a transient queue-capacity response may select the public mirror.
  // Quota, authentication, schema, and other access errors are never bypassed.
  return /currently busy|queue full/i.test(message);
}
