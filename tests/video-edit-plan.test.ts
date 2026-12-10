import { describe, expect, it } from "vitest";
import { buildAss, buildFfmpegArgs, totalDuration, validatePlan, type EditPlan } from "../lib/video-studio/edit-plan";

const plan: EditPlan = {
  width: 1080, height: 1920, fps: 30,
  clips: [
    { path: "a.mp4", inSec: 0.1, outSec: 5, hasAudio: false },
    { path: "b.mp4", inSec: 0, outSec: 5, hasAudio: true },
    { path: "c.mp4", inSec: 0, outSec: 5, hasAudio: true },
  ],
  transitions: [{ kind: "fade", seconds: 0.15 }, { kind: "smoothleft", seconds: 0.5 }],
  captions: [{ atSec: 0.4, words: [{ text: "Tiny", startSec: 0, endSec: 0.4 }, { text: "crew.", startSec: 0.4, endSec: 1.3 }] }],
  voice: { path: "v.wav", segments: [{ inSec: 0.26, outSec: 1.62, atSec: 0.4 }] },
  music: { path: "m.mp3" },
};

describe("edit plan", () => {
  it("computes total length after overlaps", () => {
    expect(totalDuration(plan)).toBeCloseTo(4.9 + 5 + 5 - 0.15 - 0.5, 2);
  });
  it("rejects bad plans", () => {
    expect(validatePlan({ ...plan, clips: [] })).toContain("no clips");
    expect(validatePlan({ ...plan, transitions: [{ kind: "fade", seconds: 9 }] }).length).toBeGreaterThan(0);
    expect(() => buildFfmpegArgs({ ...plan, clips: [] }, { assPath: "x", fontsDir: "y", outPath: "z" })).toThrow();
  });
  it("builds a graph with one xfade per join, voice, ducked music and loudness", () => {
    const { args } = buildFfmpegArgs(plan, { assPath: "/tmp/c.ass", fontsDir: "/fonts", outPath: "out.mp4" });
    const g = args[args.indexOf("-filter_complex") + 1];
    expect(g.match(/xfade=/g)).toHaveLength(2);
    expect(g).toContain("sidechaincompress");
    expect(g).toContain("loudnorm");
    expect(g).toContain("ass=filename='/tmp/c.ass'");
    expect(args.filter((a) => a === "-i")).toHaveLength(5);
    expect(args[args.length - 1]).toBe("out.mp4");
  });
  it("works without voice, music or captions", () => {
    const { args } = buildFfmpegArgs({ ...plan, voice: undefined, music: undefined, captions: [] }, { assPath: "x", fontsDir: "y", outPath: "o.mp4" });
    const g = args[args.indexOf("-filter_complex") + 1];
    expect(g).not.toContain("sidechaincompress");
    expect(g).not.toContain("ass=");
  });
  it("writes karaoke captions with per-word timing and strips ASS control characters", () => {
    const ass = buildAss({ ...plan, captions: [{ atSec: 1, words: [{ text: "Hi{x}", startSec: 0, endSec: 0.5 }, { text: "there", startSec: 0.5, endSec: 1 }] }] });
    expect(ass).toContain("{\\k50}Hi x");
    expect(ass).toContain("{\\k50}there");
    expect(ass).toContain("Dialogue: 0,0:00:01.00");
  });
});

import { buildEndCardArgs, buildEndCardAss } from "../lib/video-studio/edit-plan";
import { buildBasicEditPlan } from "../lib/video-studio/basic-plan";

describe("end card", () => {
  const card = { lines: ["Spice Garden", "12 MG Road, Kochi", "+91 98765 43210"], seconds: 2.5 };
  it("draws each locked line exactly, name first and larger", () => {
    const ass = buildEndCardAss(card, 1080, 1920);
    expect(ass).toContain("Spice Garden");
    expect(ass).toContain("12 MG Road, Kochi");
    expect(ass).toContain("+91 98765 43210");
    expect(ass.indexOf("Dialogue: 0,0:00:00.15,0:00:02.50,Name")).toBeGreaterThan(-1);
    expect(ass.match(/,Info,/g)?.length).toBe(2);
  });
  it("renders a silent clip of the right length and size", () => {
    const args = buildEndCardArgs(card, { width: 1080, height: 1920, fps: 30, assPath: "c.ass", fontsDir: "fonts", outPath: "o.mp4" });
    expect(args.join(" ")).toContain("s=1080x1920");
    expect(args).toContain("-an");
    expect(args[args.indexOf("-t") + 1]).toBe("2.5");
  });
  it("is carried from the job plan into the edit plan", () => {
    const plan = buildBasicEditPlan([{ idx: 0, seconds: 5, output_url: "https://x/a.mp4" }], { endCard: card });
    expect(plan?.endCard?.lines).toEqual(card.lines);
  });
});

describe("headlines and zoom", () => {
  it("turns shot overlay text into timed two-colour headlines and gives every cut a zoom", () => {
    const plan = buildBasicEditPlan(
      [{ idx: 0, seconds: 4, output_url: "https://x/a.mp4" }, { idx: 1, seconds: 4, output_url: "https://x/b.mp4" }],
      { script: { shots: [{ overlayText: "Fresh Biryani" }, {}] } },
    );
    expect(plan?.headlines).toHaveLength(1);
    expect(plan?.headlines?.[0].parts).toEqual([{ text: "Fresh", accent: false }, { text: "Biryani", accent: true }]);
    expect(plan?.headlines?.[0].atSec).toBe(0.25);
    expect(plan?.clips.every((c) => c.zoom !== undefined)).toBe(true);
  });
  it("writes the headline into the caption file with the accent colour", () => {
    const base = { width: 1080, height: 1920, fps: 30, clips: [{ path: "a.mp4", inSec: 0, outSec: 4, hasAudio: false }] };
    const ass = buildAss({ ...base, headlines: [{ atSec: 0.25, durSec: 3, parts: [{ text: "Fresh" }, { text: "Biryani", accent: true }] }] });
    expect(ass).toContain("Style: Head");
    expect(ass).toContain("Biryani");
    expect(ass).toContain("&HFFC800&");
  });
  it("adds a zoom filter only to clips that have one", () => {
    const plan: EditPlan = {
      width: 1080, height: 1920, fps: 30,
      clips: [
        { path: "a.mp4", inSec: 0, outSec: 4, hasAudio: false, zoom: { from: 1, to: 1.1 } },
        { path: "b.mp4", inSec: 0, outSec: 4, hasAudio: false },
      ],
    };
    const g = buildFfmpegArgs(plan, { assPath: "c.ass", fontsDir: "f", outPath: "o.mp4" }).args.join(" ");
    expect(g.match(/zoompan/g)?.length).toBe(1);
  });
  it("loops a still photo for the clip length", () => {
    const still = { ...plan, clips: [{ path: "p.jpg", inSec: 0, outSec: 4, hasAudio: false, still: true }, plan.clips[1]], transitions: [{ kind: "fade" as const, seconds: 0.15 }] };
    const { args } = buildFfmpegArgs(still, { assPath: "/tmp/c.ass", fontsDir: "/fonts", outPath: "out.mp4" });
    const k = args.indexOf("p.jpg");
    expect(args.slice(k - 7, k + 1)).toEqual(["-loop", "1", "-framerate", "30", "-t", "4", "-i", "p.jpg"]);
  });
  it("joins hard cuts with concat and only uses xfade for real transitions", () => {
    const clips = [0, 1, 2, 3, 4].map((i) => ({ path: `c${i}.mp4`, inSec: 0, outSec: 2, hasAudio: false }));
    const p: EditPlan = { width: 1080, height: 1920, fps: 30, clips, transitions: [{ kind: "cut", seconds: 0 }, { kind: "cut", seconds: 0 }, { kind: "slideleft", seconds: 0.2 }, { kind: "cut", seconds: 0 }] };
    const { args, durationSec } = buildFfmpegArgs(p, { assPath: "a", fontsDir: "f", outPath: "o.mp4" });
    const g = args[args.indexOf("-filter_complex") + 1];
    expect(g.match(/xfade=/g)).toHaveLength(1);
    expect(g).toContain("concat=n=3:v=1:a=0");
    expect(durationSec).toBeCloseTo(10 - 0.2, 2);
    expect(validatePlan(p)).toEqual([]);
  });
  it("puts every clip, group and transition on one common clock (newer ffmpeg refuses mismatched clocks)", () => {
    const clips = [0, 1, 2, 3].map((i) => ({ path: `c${i}.mp4`, inSec: 0, outSec: 2, hasAudio: false }));
    const p: EditPlan = { width: 1080, height: 1920, fps: 30, clips, transitions: [{ kind: "cut", seconds: 0 }, { kind: "slideleft", seconds: 0.2 }, { kind: "cut", seconds: 0 }] };
    const g = buildFfmpegArgs(p, { assPath: "a", fontsDir: "f", outPath: "o.mp4" }).args.join(" ");
    expect(g.match(/settb=AVTB/g)!.length).toBe(4 + 2 + 1); // 4 clips, 2 concat groups, 1 xfade
    expect(g).toContain("-t 7.8");
    // the frame-rate filter resets the clock, so the clock filter must come after it
    expect(g).toContain("concat=n=2:v=1:a=0,fps=30,settb=AVTB");
  });
});

describe("viral-style quote caption", () => {
  const base = { width: 1080, height: 1920, fps: 30, clips: [{ path: "a.mp4", inSec: 0, outSec: 4, hasAudio: false }], theme: { accent: "FFB020" } };
  it("puts the longest word in the brand colour and bigger on lines of three or more words", () => {
    const ass = buildAss({ ...base, headlines: [{ atSec: 1, durSec: 3, parts: [{ text: "Burger perfection, born from fire." }], lux: true }] });
    expect(ass).toContain("&H20B0FF&\\fscx112");
    expect(ass).toContain("perfection,");
    expect(ass).toContain("Burger");
  });
  it("leaves two-word lines plain", () => {
    const ass = buildAss({ ...base, headlines: [{ atSec: 1, durSec: 3, parts: [{ text: "every sip" }], lux: true }] });
    expect(ass).toContain("every sip");
    expect(ass).not.toContain("fscx112");
  });
});
