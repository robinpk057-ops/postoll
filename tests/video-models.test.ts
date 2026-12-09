import { describe, expect, it } from "vitest";
import {
  buildVideoPayload,
  estimateClipCostUsd,
  modelsForTier,
  nearestAllowedDuration,
} from "../lib/video-studio/models";

describe("video model registry", () => {
  it("snaps durations to what the provider accepts", () => {
    expect(nearestAllowedDuration("google/veo-3.1-fast", 5)).toBe(6);
    expect(nearestAllowedDuration("google/veo-3.1-fast", 20)).toBe(8);
    expect(nearestAllowedDuration("bytedance/seedance-2.0-mini", 2)).toBe(4);
    expect(nearestAllowedDuration("alibaba/wan-3.0", 5)).toBe(5);
  });

  it("uses measured billed cost", () => {
    expect(estimateClipCostUsd("bytedance/seedance-2.0-mini", 5)).toBeCloseTo(0.38, 2);
    expect(estimateClipCostUsd("alibaba/wan-3.0", 5)).toBeCloseTo(0.6, 2);
    expect(estimateClipCostUsd("x-ai/grok-imagine-video-1.5-lite", 5)).toBeCloseTo(0.1, 2);
  });

  it("builds the first-frame in the image_url shape", () => {
    const p = buildVideoPayload({
      modelId: "alibaba/wan-3.0",
      prompt: "x",
      seconds: 5,
      firstFrameUrl: "data:image/jpeg;base64,AAAA",
    });
    expect(p.frame_images).toEqual([
      {
        type: "image_url",
        image_url: { url: "data:image/jpeg;base64,AAAA" },
        frame_type: "first_frame",
      },
    ]);
    expect(p.aspect_ratio).toBe("9:16");
  });

  it("refuses disabled models and forces audio where required", () => {
    expect(() => buildVideoPayload({ modelId: "minimax/hailuo-3-max", prompt: "x", seconds: 5 })).toThrow();
    expect(() => buildVideoPayload({ modelId: "nope/none", prompt: "x", seconds: 5 })).toThrow();
  });

  it("lists tier models cheapest first", () => {
    expect(modelsForTier("default")[0].id).toBe("bytedance/seedance-2.0-mini");
    expect(modelsForTier("premium")[0].id).toBe("alibaba/wan-3.0");
  });
});
