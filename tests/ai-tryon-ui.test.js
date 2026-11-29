import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("explains that AI receives the original garment image, not the AR-edited overlay", () => {
  assert.match(html, /AI generation uses the original uploaded clothing photo/);
  assert.match(html, /hand-drawn outline, background-removal option and fit sliders affect only the live AR overlay/);
});

test("retains the camera, photo upload, garment tracing and manual overlay controls", () => {
  for (const id of [
    "camera", "flip", "stop", "person", "garment", "trace", "undo",
    "clear", "apply", "track", "width", "length", "x", "y",
    "rotation", "arms", "mesh", "opacity", "reset", "compare", "save"
  ]) {
    assert.match(html, new RegExp('id="' + id + '"'), "missing existing control: " + id);
  }
  assert.match(html, /window\.TryFitAI=/);
});

test("keeps photo generation opt-in and points to the official FASHN demo", () => {
  assert.match(html, /id="aiConsent"/);
  assert.match(html, /id="aiGenerate" disabled/);
  assert.match(html, /https:\/\/huggingface\.co\/spaces\/fashn-ai\/fashn-vton-1\.5/);
  assert.match(html, /https:\/\/huggingface\.co\/spaces\/merve\/fashn-vton-1\.5/);
  assert.match(html, /either public FASHN VTON 1\.5 Space/);
});
