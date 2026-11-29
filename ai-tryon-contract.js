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

function normalizeParameterName(parameter) {
  const candidate = typeof parameter?.parameter_name === "string" && parameter.parameter_name.trim()
    ? parameter.parameter_name
    : parameter?.label;
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  return candidate.toLowerCase().replace(/[^a-z0-9]/g, "");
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

  // Gradio may expose a Python parameter_name or a human-readable component
  // label. Normalize both so we can catch same-count reorderings before upload.
  const actualNames = endpointInfo.parameters.map(normalizeParameterName);
  if (actualNames.every(Boolean)) {
    const expectedNames = FASHN_PARAMETER_NAMES.map((name) => name.replace(/[^a-z0-9]/gi, "").toLowerCase());
    const mismatch = actualNames.findIndex((name, index) => name !== expectedNames[index]);
    if (mismatch !== -1) {
      throw new Error(
        `The FASHN demo API input order changed at position ${mismatch + 1}; refusing to send mismatched photos or settings.`
      );
    }
  }

  return FASHN_ENDPOINT;
}

export function extractImageUrl(output) {
  const candidates = typeof output === "string"
    ? [output]
    : [output?.url, output?.path, output?.image?.url, output?.image?.path];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    if (/^(https:\/\/|blob:|data:image\/)/i.test(candidate)) return candidate;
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
