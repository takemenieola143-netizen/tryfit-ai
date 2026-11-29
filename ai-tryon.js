// TryFit AI generative photo try-on bridge.
// Uses the official public FASHN VTON 1.5 Hugging Face ZeroGPU Space.
// No API key, paid endpoint, or private token is embedded here.
const SPACE = 'fashn-ai/fashn-vton-1.5';
const CLIENT_CDN = 'https://cdn.jsdelivr.net/npm/@gradio/client@2.8.0/dist/index.min.js';
const $ = (id) => document.getElementById(id);
const button = $('aiGenerate');
const consent = $('aiConsent');
const status = $('aiStatus');
const resultImage = $('aiResult');
const resultLink = $('aiOpenResult');
let clientPromise;
let busy = false;

function say(message) {
  if (status) status.textContent = message;
}

function syncButton() {
  if (button) button.disabled = busy || !consent?.checked;
}

consent?.addEventListener('change', syncButton);
syncButton();

function explainError(error) {
  const message = String(error?.message || error || 'Unknown error');
  if (/quota|exceeded|daily|rate.?limit/i.test(message)) {
    return 'The free Hugging Face GPU allowance may be used up. Try again after its quota resets.';
  }
  if (/queue|timeout|503|starting|sleep/i.test(message)) {
    return 'The free GPU is waking up or busy. Wait a little and try once more.';
  }
  if (/network|fetch|cors|failed to connect/i.test(message)) {
    return 'Could not connect to the public FASHN demo. Check your connection or open the demo directly.';
  }
  return `Generation failed: ${message.slice(0, 220)}`;
}

async function getClient() {
  if (!clientPromise) {
    clientPromise = import(CLIENT_CDN).then(({ Client }) =>
      Client.connect(SPACE, {
        status_callback: (state) => {
          if (state?.status === 'sleeping' || state?.status === 'building' || state?.load_status === 'pending') say('Waking the free GPU…');
          else if (state?.status === 'error' || state?.load_status === 'error') say('The public demo reported a startup error.');
        }
      })
    ).catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  }
  return clientPromise;
}

function blobAsFile(blob, name, type) {
  return new File([blob], name, { type: type || blob.type || 'image/png' });
}

button?.addEventListener('click', async () => {
  if (busy) return;
  if (!consent?.checked) {
    say('Please confirm that you want to send both images to the public FASHN demo.');
    return;
  }

  const bridge = window.TryFitAI;
  if (!bridge?.snapshotPerson || !bridge?.getGarmentBlob) {
    say('The photo tools are still loading. Refresh the page and try again.');
    return;
  }

  busy = true;
  syncButton();
  if (resultImage) resultImage.style.display = 'none';
  if (resultLink) resultLink.style.display = 'none';

  try {
    say('Preparing your photo and garment…');
    const [personBlob, garmentBlob] = await Promise.all([
      bridge.snapshotPerson(),
      bridge.getGarmentBlob()
    ]);
    if (!personBlob || !garmentBlob) {
      throw new Error('Load a person photo or start the camera, and upload a garment photo first.');
    }
    const maxBytes = 12 * 1024 * 1024;
    if (personBlob.size > maxBytes || garmentBlob.size > maxBytes) {
      throw new Error('Each image must be 12 MB or smaller. Choose smaller photos and retry.');
    }

    say('Connecting to the free FASHN VTON 1.5 GPU…');
    const [{ handle_file }, client] = await Promise.all([
      import(CLIENT_CDN),
      getClient()
    ]);

    const categoryMap = { top: 'tops', bottom: 'bottoms', dress: 'one-pieces' };
    const category = categoryMap[bridge.getCategory?.()] || 'tops';
    const photoType = $('aiGarmentPhotoType')?.value || 'flat-lay';
    const steps = Number($('aiQuality')?.value || 30);

    say('Uploading images to the public FASHN demo, then waiting for its shared GPU…');
    const response = await client.predict('/try_on', [
      handle_file(blobAsFile(personBlob, 'person.jpg', 'image/jpeg')),
      handle_file(blobAsFile(garmentBlob, 'garment.png', 'image/png')),
      category,
      photoType,
      steps,
      1.5,
      42,
      true
    ]);

    const output = response?.data?.[0];
    const url = typeof output === 'string' ? output : (output?.url || output?.path);
    if (!url) throw new Error('The demo returned no image. It may be busy; try again later.');

    if (resultImage) {
      resultImage.onload = () => say('Done — your AI-generated try-on photo is ready.');
      resultImage.onerror = () => say('The model returned a result, but this browser could not display it. Open the result link instead.');
      resultImage.src = url;
      resultImage.style.display = 'block';
    }
    if (resultLink) {
      resultLink.href = url;
      resultLink.style.display = 'inline-block';
    }
    say('Generation finished. The result is a new AI image, separate from the live AR overlay.');
  } catch (error) {
    say(explainError(error));
  } finally {
    busy = false;
    syncButton();
  }
});
