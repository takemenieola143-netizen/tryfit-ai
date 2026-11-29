// Pure contract helpers for the public FASHN Gradio Space.
// Kept separate so the API contract can be tested without a browser or GPU.
export const FASHN_ENDPOINT = "/try_on";
export const FASHN_INPUT_COUNT = 8;
export const FASHN_PARAMETER_NAMES = [
  "person_image",
  "garment_image",
  "category",
  "garment_photo_type",
  "num_timesteps",
  "guidance_scale",
  "seed",
  "segmentation_free"
];
export const FASHN_CATEGORIES = Object.freeze(["tops", "bottoms", "one-pieces"]);
export const FASHN_PHOTO_TYPES = Object.freeze(["model", "flat-lay"]);
const FASHN_PARAMETER_LABELS = [
  "Person Image",
  "Garment Image",
  "Category",
  "Photo Type",
  "Sampling Steps",
  "Guidance Scale",
  "Seed",
  "Segmentation Free"
];

function normalize(value) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parameterName(parameter) {
  if (typeof parameter?.parameter_name === "string" && parameter.parameter_name.trim()) {
    return normalize(parameter.parameter_name);
  }
  if (typeof parameter?.label === "string" && parameter.label.trim()) {
    return normalize(parameter.label);
  }
  return null;
}

export function resolveFashnEndpoint(apiInfo) {
  const endpoints = apiInfo?.named_endpoints;
  const endpointInfo = endpoints?.[FASHN_ENDPOINT] ?? endpoints?.try_on;

  if (!endpointInfo) {
    throw new Error("The FASHN demo no longer exposes its expected /try_on endpoint.");
  }
  if (!Array.isArray(endpointInfo.parameters)) {
    throw new Error("The FASHN demo did not publish its input schema; try again later.");
  }
  if (endpointInfo.parameters.length !== FASHN_INPUT_COUNT) {
    throw new Error(
      `The FASHN demo API changed (expected ${FASHN_INPUT_COUNT} inputs, found ${endpointInfo.parameters.length}).`
    );
  }

  // Validate every name Gradio does expose. One missing label must not disable
  // checks for the other positions, or a same-count reorder could slip through.
  const actualNames = endpointInfo.parameters.map(parameterName);
  const mismatch = actualNames.findIndex((name, index) => {
    if (!name) return false;
    const expectedName = normalize(FASHN_PARAMETER_NAMES[index]);
    const expectedLabel = normalize(FASHN_PARAMETER_LABELS[index]);
    return name !== expectedName && name !== expectedLabel;
  });
  if (mismatch !== -1) {
    throw new Error(
      `The FASHN demo API input order changed at position ${mismatch + 1}; refusing to send mismatched photos or settings.`
    );
  }

  return FASHN_ENDPOINT;
}

// Build the positional payload in one tested place. Gradio's public Space uses
// eight positional inputs; keeping their order here prevents UI changes from
// silently sending a photo into a settings field.
export function buildFashnPayload({
  handleFile,
  personBlob,
  garmentBlob,
  category,
  garmentPhotoType,
  numTimesteps
}) {
  if (typeof handleFile !== "function") {
    throw new TypeError("The Gradio file handler is unavailable.");
  }
  if (!personBlob || !Number.isFinite(personBlob.size) || personBlob.size <= 0) {
    throw new TypeError("A non-empty person image is required.");
  }
  if (!garmentBlob || !Number.isFinite(garmentBlob.size) || garmentBlob.size <= 0) {
    throw new TypeError("A non-empty garment image is required.");
  }
  if (!FASHN_CATEGORIES.includes(category)) {
    throw new RangeError("Unsupported FASHN garment category.");
  }
  if (!FASHN_PHOTO_TYPES.includes(garmentPhotoType)) {
    throw new RangeError("Unsupported FASHN garment photo type.");
  }

  const steps = Number(numTimesteps);
  if (!Number.isInteger(steps) || steps < 10 || steps > 50 || steps % 5 !== 0) {
    throw new RangeError("FASHN sampling steps must be a multiple of 5 from 10 to 50.");
  }

  return [
    handleFile(personBlob),
    handleFile(garmentBlob),
    category,
    garmentPhotoType,
    steps,
    1.5,
    42,
    true
  ];
}

export function extractImageUrl(output, baseUrl) {
  const candidates = typeof output === "string"
    ? [output]
    : [output?.url, output?.path, output?.image?.url, output?.image?.path];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    if (/^(https:\/\/|blob:|data:image\/)/i.test(candidate)) return candidate;

    // Gradio may return a Space-relative file route. Resolve only its known
    // file-serving forms; never turn a server filesystem path into a URL.
    if (baseUrl && /^(\/?file=|\/gradio_api\/file=)/i.test(candidate)) {
      try {
        const resolved = new URL(candidate, baseUrl);
        if (resolved.protocol === "https:") return resolved.href;
      } catch {
        // Ignore malformed or unsupported file URLs.
      }
    }
  }
  return null;
}

export function queueStatusMessage(event) {
  if (!event || event.type !== "status") return null;
  if (event.stage === "pending") {
    const position = Number.isFinite(event.position) ? ` Queue position: ${event.position + 1}.` : "";
    const eta = Number.isFinite(event.eta) && event.eta > 0 ? ` Estimated wait: about ${Math.ceil(event.eta)}s.` : "";
    return `Waiting for the shared free GPU.${position}${eta}`;
  }
  if (event.stage === "generating") return "The AI model is generating your try-on photo…";
  if (event.stage === "complete") return "The model finished; preparing your result…";
  return null;
}
