// TryFit AI generative photo try-on bridge.
// Uses the official FASHN VTON 1.5 Space, with a public HF Staff mirror only for queue-busy responses.
// No API key, paid endpoint, or private token is embedded here.
import {
  buildFashnPayload,
  extractImageUrl,
  queueStatusMessage,
  resolveFashnEndpoint
} from "./ai-tryon-contract.js";
import {
  collectFashnSubmission,
  formatSpaceStatusMessage,
  formatGenerationError,
  shouldUseFashnMirror
} from "./ai-tryon-runtime.js";

const SPACE_PRIMARY = "fashn-ai/fashn-vton-1.5";
const SPACE_MIRROR = "merve/fashn-vton-1.5";
const CLIENT_CDN = "https://cdn.jsdelivr.net/npm/@gradio/client@2.8.0/dist/index.min.js";
const $ = (id) => document.getElementById(id);
const button = $("aiGenerate");
const checkButton = $("aiCheckService");
const consent = $("aiConsent");
const status = $("aiStatus");
const resultImage = $("aiResult");
const resultLink = $("aiOpenResult");
const clientPromises = new Map();
let busy = false;

function say(message) {
  if (status) status.textContent = message;
}

function syncButton() {
  if (button) button.disabled = busy || !consent?.checked;
  if (checkButton) checkButton.disabled = busy;
}

consent?.addEventListener("change", syncButton);
syncButton();

checkButton?.addEventListener("click", async () => {
  if (busy) return;
  busy = true;
  syncButton();
  try {
    say("Checking the public FASHN demo and its API schema. No photos will be uploaded and no GPU generation will be requested…");
    const official = await getClient(SPACE_PRIMARY);
    let mirrorAvailable = false;
    try {
      const mirror = await getClient(SPACE_MIRROR);
      mirrorAvailable = mirror.endpoint === official.endpoint;
    } catch {
      // The official Space remains usable even if the optional mirror is offline.
    }
    say(mirrorAvailable
      ? `Connected: both public FASHN Spaces expose a compatible ${official.endpoint} API. No photos were uploaded and no GPU inference was requested. The mirror is used only if the official queue reports busy; daily quota and access rules are not bypassed.`
      : `Connected: the official FASHN Space exposes a compatible ${official.endpoint} API. The optional mirror is currently unavailable, but the official route can still be used. No photos were uploaded and no GPU inference was requested.`);
  } catch (error) {
    say(explainError(error));
  } finally {
    busy = false;
    syncButton();
  }
});

function explainError(error) {
  return formatGenerationError(error);
}

function onSpaceStatus(state) {
  const message = formatSpaceStatusMessage(state);
  if (message) say(message);
}

async function getClient(space = SPACE_PRIMARY) {
  if (!clientPromises.has(space)) {
    const pending = import(CLIENT_CDN).then(async ({ Client }) => {
      const client = await Client.connect(space, {
        status_callback: onSpaceStatus,
        events: ["data", "status"],
        record_history: false
      });
      // Validate the live schema before uploading either photo. This check
      // requests no GPU inference and prevents mismatched positional uploads.
      const apiInfo = await client.view_api();
      const endpoint = resolveFashnEndpoint(apiInfo);
      return { client, endpoint, space };
    }).catch((error) => {
      clientPromises.delete(space);
      throw error;
    });
    clientPromises.set(space, pending);
  }
  return clientPromises.get(space);
}

async function runPrediction(client, endpoint, payload) {
  if (typeof client.submit !== "function") {
    const response = await client.predict(endpoint, payload);
    return response?.data;
  }

  const submission = client.submit(endpoint, payload);
  if (!submission || typeof submission[Symbol.asyncIterator] !== "function") {
    const response = await client.predict(endpoint, payload);
    return response?.data;
  }

  return collectFashnSubmission(submission, (event) => {
    if (event?.type !== "status") return;
    const message = queueStatusMessage(event);
    if (message) say(message);
  });
}

button?.addEventListener("click", async () => {
  if (busy) return;
  if (!consent?.checked) {
    say("Please confirm that you want to send both images to the public FASHN demo.");
    return;
  }

  const bridge = window.TryFitAI;
  if (!bridge?.snapshotPerson || !bridge?.getGarmentBlob) {
    say("The photo tools are still loading. Refresh the page and try again.");
    return;
  }

  busy = true;
  syncButton();
  if (resultImage) resultImage.style.display = "none";
  if (resultLink) resultLink.style.display = "none";

  try {
    say("Preparing your photo and garment…");
    const [personBlob, garmentBlob] = await Promise.all([
      bridge.snapshotPerson(),
      bridge.getGarmentBlob()
    ]);
    if (!personBlob || !garmentBlob) {
      throw new Error("Load a person photo or start the camera, and upload a garment photo first.");
    }
    const maxBytes = 12 * 1024 * 1024;
    if (personBlob.size > maxBytes || garmentBlob.size > maxBytes) {
      throw new Error("Each image must be 12 MB or smaller. Choose smaller photos and retry.");
    }

    say("Connecting to the free FASHN VTON 1.5 GPU and checking its API…");
    const [{ handle_file }, official] = await Promise.all([
      import(CLIENT_CDN),
      getClient(SPACE_PRIMARY)
    ]);

    const categoryMap = { top: "tops", bottom: "bottoms", dress: "one-pieces" };
    const category = categoryMap[bridge.getCategory?.()] || "tops";
    const photoType = $("aiGarmentPhotoType")?.value || "flat-lay";
    const steps = Number($("aiQuality")?.value || 30);

    say("Uploading both images to the public FASHN demo; waiting for the shared GPU…");
    // Gradio's browser client accepts Blob/File directly through handle_file.
    const payloadOptions = {
      handleFile: handle_file,
      personBlob,
      garmentBlob,
      category,
      garmentPhotoType: photoType,
      numTimesteps: steps
    };
    let active = official;
    let data;
    try {
      data = await runPrediction(active.client, active.endpoint, buildFashnPayload(payloadOptions));
    } catch (error) {
      if (!shouldUseFashnMirror(error)) throw error;
      say("The official FASHN queue is busy. Trying the Hugging Face Staff mirror of the same model…");
      active = await getClient(SPACE_MIRROR);
      data = await runPrediction(active.client, active.endpoint, buildFashnPayload(payloadOptions));
    }
    const output = Array.isArray(data) ? data[0] : data;
    const url = extractImageUrl(output, active.client.config?.root);
    if (!url) throw new Error("The demo returned no displayable image URL. It may be busy; try again later.");

    if (resultImage) {
      resultImage.onload = () => say("Done — your AI-generated try-on photo is ready.");
      resultImage.onerror = () => say("The model returned a result, but this browser could not display it. Open the result link instead.");
      resultImage.src = url;
      resultImage.style.display = "block";
    }
    if (resultLink) {
      resultLink.href = url;
      resultLink.style.display = "inline-block";
    }
    say("Generation finished using " + active.space + ". The result is a new AI image, separate from the live AR overlay.");
  } catch (error) {
    say(explainError(error));
  } finally {
    busy = false;
    syncButton();
  }
});
