import test from "node:test";
import assert from "node:assert/strict";
import {
  FASHN_ENDPOINT,
  FASHN_PARAMETER_NAMES,
  buildFashnPayload,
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

test("builds the exact eight-value payload in FASHN's published order", () => {
  const person = { size: 10, marker: "person" };
  const garment = { size: 20, marker: "garment" };
  const calls = [];
  const payload = buildFashnPayload({
    handleFile: (file) => { calls.push(file.marker); return `file:${file.marker}`; },
    personBlob: person,
    garmentBlob: garment,
    category: "tops",
    garmentPhotoType: "flat-lay",
    numTimesteps: "30"
  });
  assert.deepEqual(calls, ["person", "garment"]);
  assert.deepEqual(payload, ["file:person", "file:garment", "tops", "flat-lay", 30, 1.5, 42, true]);
});

test("accepts every published garment category and photo type", () => {
  for (const category of ["tops", "bottoms", "one-pieces"]) {
    for (const garmentPhotoType of ["model", "flat-lay"]) {
      const payload = buildFashnPayload({
        handleFile: (file) => file,
        personBlob: { size: 1 },
        garmentBlob: { size: 1 },
        category,
        garmentPhotoType,
        numTimesteps: 50
      });
      assert.equal(payload[2], category);
      assert.equal(payload[3], garmentPhotoType);
    }
  }
});

test("rejects empty images before building a generation payload", () => {
  const base = {
    handleFile: (file) => file,
    personBlob: { size: 1 },
    garmentBlob: { size: 1 },
    category: "tops",
    garmentPhotoType: "model",
    numTimesteps: 30
  };
  assert.throws(() => buildFashnPayload({ ...base, personBlob: { size: 0 } }), /person image/i);
  assert.throws(() => buildFashnPayload({ ...base, garmentBlob: null }), /garment image/i);
});

test("rejects invalid categories, photo types and sampling-step values", () => {
  const base = {
    handleFile: (file) => file,
    personBlob: { size: 1 },
    garmentBlob: { size: 1 },
    category: "tops",
    garmentPhotoType: "model",
    numTimesteps: 30
  };
  assert.throws(() => buildFashnPayload({ ...base, category: "shirt" }), /category/i);
  assert.throws(() => buildFashnPayload({ ...base, garmentPhotoType: "catalog" }), /photo type/i);
  for (const numTimesteps of [9, 11, 55, "fast", null]) {
    assert.throws(() => buildFashnPayload({ ...base, numTimesteps }), /sampling steps/i);
  }
});


test("resolves Gradio file routes against the official Space root", () => {
  assert.equal(
    extractImageUrl({ url: "/file=tmp/result.png" }, "https://demo.hf.space/"),
    "https://demo.hf.space/file=tmp/result.png"
  );
  assert.equal(
    extractImageUrl({ path: "/gradio_api/file=tmp/result.png" }, "https://demo.hf.space/"),
    "https://demo.hf.space/gradio_api/file=tmp/result.png"
  );
});

test("does not resolve arbitrary relative or server filesystem paths", () => {
  assert.equal(extractImageUrl({ path: "/tmp/gradio/result.png" }, "https://demo.hf.space/"), null);
  assert.equal(extractImageUrl({ url: "result.png" }, "https://demo.hf.space/"), null);
});
