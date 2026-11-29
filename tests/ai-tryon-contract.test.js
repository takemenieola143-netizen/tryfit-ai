import test from "node:test";
import assert from "node:assert/strict";
import {
  FASHN_ENDPOINT,
  extractImageUrl,
  queueStatusMessage,
  resolveFashnEndpoint
} from "../ai-tryon-contract.js";

const eightInputs = Array.from({ length: 8 }, (_, index) => ({ label: `input-${index + 1}` }));

test("resolves the live FASHN try_on endpoint with the expected eight inputs", () => {
  assert.equal(resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters: eightInputs } } }), "/try_on");
});

test("accepts Gradio endpoint keys without the leading slash", () => {
  assert.equal(resolveFashnEndpoint({ named_endpoints: { try_on: { parameters: eightInputs } } }), "/try_on");
});

test("rejects a missing endpoint before image upload", () => {
  assert.throws(() => resolveFashnEndpoint({ named_endpoints: {} }), /expected \/try_on/i);
});

test("rejects an API input-count change instead of sending a misaligned payload", () => {
  assert.throws(
    () => resolveFashnEndpoint({ named_endpoints: { "/try_on": { parameters: eightInputs.slice(0, 7) } } }),
    /expected 8 inputs, found 7/
  );
});

test("extracts absolute Gradio result URLs from supported response shapes", () => {
  assert.equal(extractImageUrl("https://example.test/result.png"), "https://example.test/result.png");
  assert.equal(extractImageUrl({ url: "https://example.test/result.png" }), "https://example.test/result.png");
  assert.equal(extractImageUrl({ path: "blob:https://example.test/id" }), "blob:https://example.test/id");
});

test("does not expose local filesystem paths as browser image URLs", () => {
  assert.equal(extractImageUrl({ path: "/tmp/gradio/result.png" }), null);
});

test("formats queue position and generation status for the user", () => {
  assert.match(queueStatusMessage({ type: "status", stage: "pending", position: 2, eta: 8 }), /position: 3/i);
  assert.match(queueStatusMessage({ type: "status", stage: "generating" }), /generating/i);
  assert.equal(queueStatusMessage({ type: "data", stage: "complete" }), null);
});
