import test from "node:test";
import assert from "node:assert/strict";
import {
  FASHN_ENDPOINT,
  FASHN_PARAMETER_NAMES,
  extractImageUrl,
  queueStatusMessage,
  resolveFashnEndpoint
} from "../ai-tryon-contract.js";

const namedInputs = (names = FASHN_PARAMETER_NAMES) => names.map((name) => ({ parameter_name: name, label: name }));
const labeledInputs = (labels) => labels.map((label) => ({ label }));

test("resolves the FASHN endpoint with the expected eight named inputs", () => {
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters: namedInputs() } } }),
    "/try_on"
  );
});

test("accepts the Space's human-readable Gradio component labels", () => {
  const labels = ["Person Image", "Garment Image", "Category", "Photo Type", "Sampling Steps", "Guidance Scale", "Seed", "Segmentation Free"];
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters: labeledInputs(labels) } } }),
    "/try_on"
  );
});

test("prefers Python parameter names when Gradio labels are customized", () => {
  const parameters = FASHN_PARAMETER_NAMES.map((name) => ({ parameter_name: name, label: "Custom label" }));
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters } } }),
    "/try_on"
  );
});

test("accepts Gradio endpoint keys without the leading slash", () => {
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { try_on: { parameters: namedInputs() } } }),
    "/try_on"
  );
});

test("rejects a missing endpoint before image upload", () => {
  assert.throws(() => resolveFashnEndpoint({ named_endpoints: {} }), /expected \/try_on/i);
});

test("rejects an API input-count change instead of sending a misaligned payload", () => {
  assert.throws(
    () => resolveFashnEndpoint({
      named_endpoints: { [FASHN_ENDPOINT]: { parameters: namedInputs().slice(0, 7) } }
    }),
    /expected 8 inputs, found 7/
  );
});

test("rejects same-count API input reordering before photo upload", () => {
  const reordered = [...FASHN_PARAMETER_NAMES];
  [reordered[0], reordered[1]] = [reordered[1], reordered[0]];
  assert.throws(
    () => resolveFashnEndpoint({
      named_endpoints: { [FASHN_ENDPOINT]: { parameters: namedInputs(reordered) } }
    }),
    /input order changed at position 1/
  );
});

test("falls back to count validation if Gradio omits parameter labels", () => {
  const unlabeled = Array.from({ length: 8 }, () => ({}));
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters: unlabeled } } }),
    "/try_on"
  );
});

test("checks known positions even when another schema label is missing", () => {
  const parameters = namedInputs();
  [parameters[0], parameters[1]] = [parameters[1], parameters[0]];
  parameters[7] = {};
  assert.throws(
    () => resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters } } }),
    /input order changed at position 1/
  );
});

test("accepts a partially labeled schema when every known position matches", () => {
  const parameters = namedInputs();
  parameters[7] = {};
  assert.equal(
    resolveFashnEndpoint({ named_endpoints: { [FASHN_ENDPOINT]: { parameters } } }),
    "/try_on"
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
