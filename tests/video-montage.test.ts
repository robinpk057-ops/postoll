import { describe, expect, it } from "vitest";
import { buildBasicEditPlan } from "../lib/video-studio/basic-plan";
import { fitClipsToDurations, totalDuration, validatePlan } from "../lib/video-studio/edit-plan";
import { pickRecipe, RECIPES, seededRandom } from "../lib/video-studio/edit-recipes";
import { pickCutaways } from "../lib/video-studio/brand-kit";

const shots = [
  { idx: 0, seconds: 5, output_url: "https://x/a.mp4" },
  { idx: 1, seconds: 4, output_url: "https://x/p1.png", shot_type: "image_motion" },
  { idx: 2, seconds: 5, output_url: "https://x/b.mp4" },
  { idx: 3, seconds: 4, output_url: "https://x/p2.png", shot_type: "image_motion" },
];
const cut = ["https://x/c1.png", "https://x/c2.png"];

describe("montage edit", () => {
  it("cuts a food video quickly, about one cut every 1 to 1.5 seconds, and is a valid plan", () => {
    const plan = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-1" })!;
    expect(validatePlan(plan)).toEqual([]);
    const avg = totalDuration(plan) / plan.clips.length;
    expect(plan.clips.length).toBeGreaterThanOrEqual(12);
    expect(avg).toBeGreaterThan(0.7);
    expect(avg).toBeLessThan(1.6);
  });
  it("keeps the video about as long as the shots plus the cutaways", () => {
    const plan = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-1" })!;
    expect(totalDuration(plan)).toBeGreaterThan(17);
    expect(totalDuration(plan)).toBeLessThan(24);
  });
  it("gives the same edit for the same seed and a different one for another seed", () => {
    const a = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-1" })!;
    const b = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-1" })!;
    const c = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-2" })!;
    expect(a).toEqual(b);
    expect(JSON.stringify(a.transitions)).not.toEqual(JSON.stringify(c.transitions));
  });
  it("slips real photo cutaways between cuts, and none when there are none", () => {
    const withCut = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "s" })!;
    expect(withCut.clips.some((c) => cut.includes(c.path) && c.still)).toBe(true);
    const without = buildBasicEditPlan(shots, { stylePack: "food", seed: "s" })!;
    expect(without.clips.some((c) => cut.includes(c.path))).toBe(false);
  });
  it("shows a still photo as several angles with different framing", () => {
    const plan = buildBasicEditPlan([{ idx: 0, seconds: 4, output_url: "https://x/p.png", shot_type: "image_motion" }], { stylePack: "food", seed: "s" })!;
    const photo = plan.clips.filter((c) => c.path === "https://x/p.png");
    expect(photo.length).toBeGreaterThan(1);
    expect(photo.every((c) => c.still)).toBe(true);
    expect(new Set(photo.map((c) => JSON.stringify(c.focus))).size).toBeGreaterThan(1);
  });
  it("uses almost-hard cuts inside one shot and styled transitions between scenes", () => {
    const plan = buildBasicEditPlan(shots, { stylePack: "food", cutaways: cut, seed: "job-1" })!;
    const tr = plan.transitions!;
    expect(tr.some((t) => t.seconds <= 0.05)).toBe(true);
    expect(tr.some((t) => t.kind !== "fade")).toBe(true);
    expect(tr.every((t) => t.seconds > 0)).toBe(true);
  });
  it("places the headline where its shot starts", () => {
    const plan = buildBasicEditPlan(shots, { stylePack: "food", seed: "s", script: { shots: [{}, {}, { overlayText: "Fresh Chai" }] } })!;
    expect(plan.headlines).toHaveLength(1);
    expect(plan.headlines![0].atSec).toBeGreaterThan(8);
  });
});

describe("photo length and short files", () => {
  it("never holds a photo shot longer than about 2.4 seconds", () => {
    const plan = buildBasicEditPlan([{ idx: 0, seconds: 6, output_url: "https://x/p.png", shot_type: "image_motion" }], { stylePack: "food", seed: "s" })!;
    expect(plan.clips.reduce((a, c) => a + (c.outSec - c.inSec), 0)).toBeLessThanOrEqual(2.41);
  });
  it("squeezes cuts to fit when a clip file is shorter than planned, so no cut lands past its end", () => {
    const plan = buildBasicEditPlan([{ idx: 0, seconds: 5, output_url: "https://x/a.mp4" }, { idx: 1, seconds: 5, output_url: "https://x/b.mp4" }], { stylePack: "food", seed: "job-1" })!;
    const fit = fitClipsToDurations(plan, { "https://x/a.mp4": 4.0, "https://x/b.mp4": 5.0 });
    for (const c of fit.clips.filter((c) => c.path === "https://x/a.mp4")) expect(c.outSec).toBeLessThanOrEqual(4.0);
    for (const c of fit.clips.filter((c) => c.path === "https://x/b.mp4")) expect(c.outSec).toBeLessThanOrEqual(5.0);
    expect(validatePlan(fit)).toEqual([]);
  });
  it("leaves clips alone when the files are long enough", () => {
    const plan = buildBasicEditPlan([{ idx: 0, seconds: 5, output_url: "https://x/a.mp4" }], { stylePack: "food", seed: "s" })!;
    expect(fitClipsToDurations(plan, { "https://x/a.mp4": 5.3 }).clips).toEqual(plan.clips);
  });
});

describe("recipes", () => {
  it("picks by style pack, with a calm recipe for luxury and a fast one for fitness", () => {
    expect(pickRecipe("food").id).toBe("fast-food");
    expect(pickRecipe("luxury").id).toBe("calm-premium");
    expect(pickRecipe("fitness").id).toBe("energetic");
    expect(pickRecipe(undefined).id).toBe("story");
  });
  it("only uses transitions the renderer supports", () => {
    const ok = new Set(["fade", "smoothleft", "smoothright", "wipeleft", "wiperight", "dissolve", "fadeblack", "slideleft", "slideright", "slideup", "circleopen", "pixelize", "hblur"]);
    for (const r of Object.values(RECIPES)) for (const t of r.transitions) expect(ok.has(t)).toBe(true);
  });
  it("seeded random is repeatable", () => {
    const a = seededRandom("x"); const b = seededRandom("x");
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("cutaway photos from the kit", () => {
  const mk = (id: string, kind: string, used = 0) => ({ id, kind, label: null, url: `u/${id}`, times_used: used, last_used_at: null }) as never;
  it("takes the least-used photos that were not already chosen, up to the limit", () => {
    const assets = [mk("a", "exterior", 3), mk("b", "dish", 0), mk("c", "interior", 1), mk("d", "exterior", 0), mk("e", "logo", 0)];
    const got = pickCutaways(assets, ["b"], 2);
    expect(got.map((x) => x.id)).toEqual(["d", "c"]);
  });
});
