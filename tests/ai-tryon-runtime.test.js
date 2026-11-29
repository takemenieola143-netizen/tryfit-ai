import test from "node:test";
import assert from "node:assert/strict";
import {
  collectFashnSubmission,
  DEFAULT_FASHN_TIMEOUT_MS,
  formatSpaceStatusMessage,
  formatGenerationError,
  shouldUseFashnMirror
} from "../ai-tryon-runtime.js";

test("documents all expected Hugging Face Space startup states", () => {
  assert.match(formatSpaceStatusMessage({ status: "sleeping" }), /waking/i);
  assert.match(formatSpaceStatusMessage({ status: "building" }), /starting/i);
  assert.match(formatSpaceStatusMessage({ status: "running" }), /online/i);
  assert.match(formatSpaceStatusMessage({ status: "stopped" }), /stopped/i);
  assert.match(
    formatSpaceStatusMessage({
      status: "space_error",
      detail: "BUILD_ERROR",
      message: "Dependency installation failed"
    }),
    /BUILD_ERROR.*Dependency installation failed/
  );
  assert.equal(formatSpaceStatusMessage({ status: "unknown" }), null);
  assert.equal(formatSpaceStatusMessage(null), null);
});

test("uses a ten-minute default timeout for a shared free GPU request", () => {
  assert.equal(DEFAULT_FASHN_TIMEOUT_MS, 10 * 60 * 1000);
});

test("collects the final Gradio data event and forwards queue updates", async () => {
  const events = [
    { type: "status", stage: "pending", position: 0 },
    { type: "status", stage: "generating" },
    { type: "data", data: [{ url: "https://example.test/try-on.png" }] },
    { type: "status", stage: "complete" }
  ];
  const submission = {
    [Symbol.asyncIterator]: async function* () {
      yield* events;
    }
  };
  const received = [];

  const result = await collectFashnSubmission(submission, (event) => received.push(event), 1000);

  assert.deepEqual(result, [{ url: "https://example.test/try-on.png" }]);
  assert.deepEqual(received, events);
});

test("surfaces a Gradio status error instead of returning an empty result", async () => {
  const submission = {
    [Symbol.asyncIterator]: async function* () {
      yield { type: "status", stage: "error", message: "Daily GPU quota exceeded" };
    }
  };

  await assert.rejects(
    collectFashnSubmission(submission, () => {}, 1000),
    /Daily GPU quota exceeded/
  );
});

test("cancels a submission and closes its iterator when the queue times out", async () => {
  let cancelled = false;
  let returned = false;
  const submission = {
    [Symbol.asyncIterator]() {
      return {
        next: () => new Promise(() => {}),
        return: async () => {
          returned = true;
          return { done: true };
        }
      };
    },
    cancel() {
      cancelled = true;
    }
  };

  await assert.rejects(
    collectFashnSubmission(submission, () => {}, 15),
    /did not finish within/
  );
  assert.equal(cancelled, true);
  assert.equal(returned, true);
});

test("rejects invalid submissions and timeout values", async () => {
  await assert.rejects(collectFashnSubmission(null), /async iterator/i);
  const submission = {
    [Symbol.asyncIterator]: async function* () {
      yield { type: "data", data: [] };
    }
  };
  await assert.rejects(collectFashnSubmission(submission, () => {}, 0), /positive finite/i);
});


test("explains transient Space busy responses without implying a result was generated", () => {
  assert.match(
    formatGenerationError(new Error("This application is currently busy. Please try again.")),
    /shared free FASHN demo is busy/i
  );
  assert.match(formatGenerationError(new Error("Daily GPU quota exceeded")), /allowance may be used up/i);
  assert.match(formatGenerationError(new Error("Network fetch failed")), /could not connect/i);
});


test("uses the HF Staff mirror only for explicit queue-busy errors", () => {
  assert.equal(shouldUseFashnMirror(new Error("This application is currently busy. Please try again.")), true);
  assert.equal(shouldUseFashnMirror(new Error("Queue full")), true);
  assert.equal(shouldUseFashnMirror(new Error("Daily GPU quota exceeded")), false);
  assert.equal(shouldUseFashnMirror(new Error("Authentication required")), false);
  assert.equal(shouldUseFashnMirror(new Error("API schema changed")), false);
});
