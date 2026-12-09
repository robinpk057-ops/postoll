/**
 * Video model registry (Phase 1, slice 1).
 *
 * One place that knows each model's rules and measured cost, so the rest of
 * the Video Studio never hard-codes a model name, a duration limit or a
 * payload shape. Costs are the amounts OpenRouter BILLED in the Dec 9 2026
 * Phase 0 tests, not list prices. Pure code: no network, no secrets.
 */

export type VideoTier = "default" | "premium" | "filler" | "calm" | "disabled";
export type AudioRule = "optional" | "always";

export interface VideoModelSpec {
  id: string;
  label: string;
  tier: VideoTier;
  /** Measured billed USD per output second (480p/720p/1080p as noted). */
  costPerSecondUsd: number;
  /** Resolution the measured cost was billed at. */
  resolution: string;
  /** Exact durations the provider accepts, in seconds. */
  durations: readonly number[];
  /** "always" = provider rejects generate_audio=false. */
  audio: AudioRule;
  supportsFirstFrame: boolean;
  notes: string;
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const VIDEO_MODELS: Record<string, VideoModelSpec> = {
  "bytedance/seedance-2.0-mini": {
    id: "bytedance/seedance-2.0-mini",
    label: "Seedance 2.0 Mini",
    tier: "default",
    costPerSecondUsd: 0.076,
    resolution: "720p",
    durations: range(4, 15),
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Default hero-shot model. Strong scene progress.",
  },
  "alibaba/wan-3.0": {
    id: "alibaba/wan-3.0",
    label: "Wan 3.0",
    tier: "premium",
    costPerSecondUsd: 0.12,
    resolution: "1080p",
    durations: range(2, 30),
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Best picture quality. Billed $0.12/s vs $0.10 listed.",
  },
  "x-ai/grok-imagine-video-1.5-lite": {
    id: "x-ai/grok-imagine-video-1.5-lite",
    label: "Grok Imagine Lite",
    tier: "filler",
    costPerSecondUsd: 0.02,
    resolution: "480p",
    durations: range(1, 15),
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Cheap filler and drafts. 480p output.",
  },
  "google/veo-3.1-fast": {
    id: "google/veo-3.1-fast",
    label: "Veo 3.1 Fast",
    tier: "calm",
    costPerSecondUsd: 0.1,
    resolution: "720p",
    durations: [4, 6, 8],
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Sharp but nearly static. Calm shots only.",
  },
  "google/veo-3.1-lite": {
    id: "google/veo-3.1-lite",
    label: "Veo 3.1 Lite",
    tier: "disabled",
    costPerSecondUsd: 0.05,
    resolution: "720p",
    durations: [4, 6, 8],
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Almost static in tests. Not used for motion.",
  },
  "minimax/hailuo-3-max": {
    id: "minimax/hailuo-3-max",
    label: "Hailuo 3 Max",
    tier: "disabled",
    costPerSecondUsd: 0.08,
    resolution: "768p",
    durations: range(5, 15),
    audio: "optional",
    supportsFirstFrame: true,
    notes: "Odd physics in tests. Dropped.",
  },
  "google/gemini-omni-1.2-flash": {
    id: "google/gemini-omni-1.2-flash",
    label: "Gemini Omni 1.2 Flash",
    tier: "disabled",
    costPerSecondUsd: 0.07,
    resolution: "720p",
    durations: range(3, 15),
    audio: "always",
    supportsFirstFrame: true,
    notes: "Test generation failed on the provider side. Retest before use.",
  },
};

export function getVideoModel(id: string): VideoModelSpec {
  const spec = VIDEO_MODELS[id];
  if (!spec) throw new Error(`Unknown video model: ${id}`);
  return spec;
}

/** Models the pipeline may use for a tier, cheapest first. */
export function modelsForTier(tier: Exclude<VideoTier, "disabled">): VideoModelSpec[] {
  return Object.values(VIDEO_MODELS)
    .filter((m) => m.tier === tier)
    .sort((a, b) => a.costPerSecondUsd - b.costPerSecondUsd);
}

/** Closest duration the model accepts; ties go to the longer clip. */
export function nearestAllowedDuration(modelId: string, seconds: number): number {
  const { durations } = getVideoModel(modelId);
  let best = durations[0];
  for (const d of durations) {
    const gap = Math.abs(d - seconds);
    const bestGap = Math.abs(best - seconds);
    if (gap < bestGap || (gap === bestGap && d > best)) best = d;
  }
  return best;
}

/** Cost of one clip, after snapping to an allowed duration. */
export function estimateClipCostUsd(modelId: string, seconds: number): number {
  const spec = getVideoModel(modelId);
  const billed = nearestAllowedDuration(modelId, seconds);
  return Number((billed * spec.costPerSecondUsd).toFixed(4));
}

export interface VideoRequest {
  modelId: string;
  prompt: string;
  seconds: number;
  aspectRatio?: string;
  generateAudio?: boolean;
  firstFrameUrl?: string;
}

/**
 * Builds a request body that the provider will accept: allowed duration,
 * audio rule respected, first frame in the image_url shape OpenRouter needs.
 */
export function buildVideoPayload(req: VideoRequest): Record<string, unknown> {
  const spec = getVideoModel(req.modelId);
  if (spec.tier === "disabled") {
    throw new Error(`Video model ${spec.id} is disabled (${spec.notes})`);
  }
  if (req.firstFrameUrl && !spec.supportsFirstFrame) {
    throw new Error(`Video model ${spec.id} does not accept a first frame`);
  }
  const payload: Record<string, unknown> = {
    model: spec.id,
    prompt: req.prompt,
    duration: nearestAllowedDuration(spec.id, req.seconds),
    aspect_ratio: req.aspectRatio ?? "9:16",
    generate_audio: spec.audio === "always" ? true : Boolean(req.generateAudio),
  };
  if (req.firstFrameUrl) {
    payload.frame_images = [
      {
        type: "image_url",
        image_url: { url: req.firstFrameUrl },
        frame_type: "first_frame",
      },
    ];
  }
  return payload;
}
