// TryFit AI generative photo try-on bridge.
// Uses the official public FASHN VTON 1.5 Hugging Face ZeroGPU Space.
// No API key, paid endpoint, or private token is embedded here.
import {
  buildFashnPayload,
  extractImageUrl,
  queueStatusMessage,
  resolveFashnEndpoint
} from "./ai-tryon-contract.js";

const SPACE = "fashn-ai/fashn-vton-1.5";
const CLIENT_CDN = "https://cdn.jsdelivr.net/npm/@gradio/client@2.8.0/dist/index.min.js";
const $ = (id) => document.getElementById(id);
const button = $("aiGenerate");
const checkButton = $("aiCheckService");
const consent = $("aiConsent");
const status = $("aiStatus");
const resultImage = $("aiResult");
const resultLink = $("aiOpenResult");
let clientPromise;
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
    const { endpoint } = await getClient();
    say(`Connected: the public FASHN demo exposes a compatible ${endpoint} API. This check uploads no photos and requests no GPU inference; queue and quota are checked only during generation.`);
  } catch (error) {
    say(explainError(error));
  } finally {
    busy = false;
    syncButton();
  }
});

function explainError(error) {
  const message = String(error?.message || error || "Unknown error");
  if (/quota|exceeded|daily|rate.?limit/i.test(message)) {
    return "The free Hugging Face GPU allowance may be used up. Try again after its quota resets.";
  }
  if (/queue|timeout|503|starting|sleep|waking/i.test(message)) {
    return "The free GPU is waking up or busy. Wait a little and try once more.";
  }
  if (/network|fetch|cors|failed to connect|load failed/i.test(message)) {
    return "Could not connect to the public FASHN demo. Check your connection or open the demo directly.";
  }
  return `Generation failed: ${message.slice(0, 220)}`;
}

function onSpaceStatus(state) {
  const current = state?.status;
  if (current === "sleeping") say("Waking the free FASHN GPU…");
  else if (current === "building") say("The public FASHN demo is starting. This can take a little while…");
  else if (current === "error" || current === "space_error") say("The public FASHN demo reported a startup error.");
}

async function getClient() {
  if (!clientPromise) {
    clientPromise = import(CLIENT_CDN).then(async ({ Client }) => {
      const client = await Client.connect(SPACE, {
        status_callback: onSpaceStatus,
        space_status: onSpaceStatus,
        events: ["data", "status"]
      });
      // Read the live Space schema before uploading either photo. This catches
      // renamed endpoints or changed input counts without spending GPU quota.
      const apiInfo = await client.view_api();
      const endpoint = resolveFashnEndpoint(apiInfo);
      return { client, endpoint };
    }).catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  }
  return clientPromise;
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

  let outputData;
  for await (const event of submission) {
    if (event?.type === "status") {
      if (event.stage === "error") {
        throw new Error(event.message || "The FASHN GPU request failed.");
      }
      const message = queueStatusMessage(event);
      if (message) say(message);
    } else if (event?.type === "data") {
      outputData = event.data;
    }
  }
  return outputData;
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
    const [{ handle_file }, { client, endpoint }] = await Promise.all([
      import(CLIENT_CDN),
      getClient()
    ]);

    const categoryMap = { top: "tops", bottom: "bottoms", dress: "one-pieces" };
    const category = categoryMap[bridge.getCategory?.()] || "tops";
    const photoType = $("aiGarmentPhotoType")?.value || "flat-lay";
    const steps = Number($("aiQuality")?.value || 30);

    say("Uploading both images to the public FASHN demo; waiting for the shared GPU…");
    // Gradio's browser client accepts Blob/File directly through handle_file.
    const payload = buildFashnPayload({
      handleFile: handle_file,
      personBlob,
      garmentBlob,
      category,
      garmentPhotoType: photoType,
      numTimesteps: steps
    });
    const data = await runPrediction(client, endpoint, payload);
    const output = Array.isArray(data) ? data[0] : data;
    const url = extractImageUrl(output);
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
    say("Generation finished. The result is a new AI image, separate from the live AR overlay.");
  } catch (error) {
    say(explainError(error));
  } finally {
    busy = false;
    syncButton();
  }
});
