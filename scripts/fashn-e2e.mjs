import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { Client, handle_file } from "@gradio/client";
import {
  buildFashnPayload,
  extractImageUrl,
  resolveFashnEndpoint,
  queueStatusMessage
} from "../ai-tryon-contract.js";
import {
  collectFashnSubmission,
  formatSpaceStatusMessage,
  shouldUseFashnMirror
} from "../ai-tryon-runtime.js";

const SPACE_CANDIDATES = [
  "fashn-ai/fashn-vton-1.5",
  "merve/fashn-vton-1.5"
];
const INPUT_BASE = "https://huggingface.co/spaces/fashn-ai/fashn-vton-1.5/resolve/main/assets/examples/";
const PERSON_NAME = "person3.png";
const GARMENT_NAME = "garment3.jpeg";
const TIMEOUT_MS = 10 * 60 * 1000;

async function fetchSample(name, mimeType) {
  const response = await fetch(INPUT_BASE + name, {
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) {
    throw new Error("Could not download official FASHN example " + name + ": HTTP " + response.status);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 1024) {
    throw new Error("Official FASHN example " + name + " was unexpectedly small.");
  }
  return new File([bytes], name, { type: mimeType });
}

function detectImageFormat(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: "png", mimeType: "image/png" };
  }
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return { extension: "jpg", mimeType: "image/jpeg" };
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return { extension: "webp", mimeType: "image/webp" };
  }
  if (bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) {
    return { extension: "gif", mimeType: "image/gif" };
  }
  return null;
}

async function downloadResult(url, rootUrl) {
  if (url.startsWith("data:image/")) {
    const match = url.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
    if (!match) throw new Error("The model returned an unsupported inline image format.");
    return { bytes: Buffer.from(match[2], "base64"), declaredMimeType: match[1] };
  }
  if (url.startsWith("blob:")) {
    throw new Error("The model returned a browser-only blob URL; no downloadable image URL was provided.");
  }
  const resolvedUrl = new URL(url, rootUrl).href;
  const response = await fetch(resolvedUrl, {
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) {
    throw new Error("The generated image could not be downloaded: HTTP " + response.status);
  }
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    declaredMimeType: (response.headers.get("content-type") || "").split(";")[0].toLowerCase()
  };
}

async function connectToSpace(space) {
  const client = await Client.connect(space, {
    events: ["data", "status"],
    record_history: false,
    status_callback: (state) => {
      const message = formatSpaceStatusMessage(state);
      if (message) console.log(space + ": " + message);
    }
  });
  const apiInfo = await client.view_api();
  const endpoint = resolveFashnEndpoint(apiInfo);
  console.log("Connected to " + space + " using " + endpoint + "; schema validated.");
  return { client, endpoint, space };
}

async function main() {
  const [personFile, garmentFile] = await Promise.all([
    fetchSample(PERSON_NAME, "image/png"),
    fetchSample(GARMENT_NAME, "image/jpeg")
  ]);

  let selected = null;
  let data = null;
  let lastError = null;

  for (let index = 0; index < SPACE_CANDIDATES.length; index += 1) {
    const space = SPACE_CANDIDATES[index];
    let connection;
    try {
      connection = await connectToSpace(space);
      const payload = buildFashnPayload({
        handleFile: handle_file,
        personBlob: personFile,
        garmentBlob: garmentFile,
        category: "tops",
        garmentPhotoType: "flat-lay",
        numTimesteps: 20
      });

      console.log("Submitting the official public example pair to " + space + " at 20 sampling steps.");
      const submission = connection.client.submit(connection.endpoint, payload);
      data = await collectFashnSubmission(submission, (event) => {
        if (event?.type === "status") {
          const message = queueStatusMessage(event);
          if (message) console.log(message);
          if (event.stage === "error") {
            console.error("Generation status error: " + String(event.message || "unknown"));
          }
        }
      }, TIMEOUT_MS);
      selected = connection;
      break;
    } catch (error) {
      lastError = error;
      connection?.client.close?.();
      if (shouldUseFashnMirror(error) && index < SPACE_CANDIDATES.length - 1) {
        console.log(space + " is busy; trying the next public FASHN Space. This is a separate queue, not extra daily quota.");
        continue;
      }
      throw error;
    }
  }

  if (!selected) {
    throw lastError || new Error("No public FASHN Space returned a result.");
  }

  try {
    const output = Array.isArray(data) ? data[0] : data;
    const resultUrl = extractImageUrl(output, selected.client.config?.root);
    if (!resultUrl) {
      throw new Error("FASHN completed without a recognized hosted image URL. Output shape: " + JSON.stringify(output).slice(0, 500));
    }

    const downloaded = await downloadResult(resultUrl, selected.client.config?.root || "https://huggingface.co/");
    const format = detectImageFormat(downloaded.bytes);
    if (!format || downloaded.bytes.length < 4096) {
      throw new Error("FASHN returned data that did not validate as a non-trivial PNG, JPEG, WebP or GIF image.");
    }

    await mkdir("artifacts", { recursive: true });
    const outputPath = "artifacts/fashn-tryon-result." + format.extension;
    await writeFile(outputPath, downloaded.bytes);

    const summary = {
      result: "success",
      modelSpace: "fashn-ai/fashn-vton-1.5",
      inferenceSpace: selected.space,
      endpoint: selected.endpoint,
      usedMirror: selected.space !== SPACE_CANDIDATES[0],
      samplePerson: PERSON_NAME,
      sampleGarment: GARMENT_NAME,
      category: "tops",
      garmentPhotoType: "flat-lay",
      samplingSteps: 20,
      outputFile: outputPath,
      outputMimeType: format.mimeType,
      declaredMimeType: downloaded.declaredMimeType,
      outputBytes: downloaded.bytes.length,
      outputSha256: createHash("sha256").update(downloaded.bytes).digest("hex"),
      note: "Generated using official public FASHN example images; no user photos or credentials were used."
    };
    await writeFile("artifacts/fashn-e2e-result.json", JSON.stringify(summary, null, 2) + "\n");
    console.log("FASHN_END_TO_END_SUCCESS " + JSON.stringify(summary));
  } finally {
    selected.client.close?.();
  }
}

main().catch((error) => {
  console.error("FASHN_END_TO_END_FAILED " + String(error?.stack || error));
  process.exitCode = 1;
});
