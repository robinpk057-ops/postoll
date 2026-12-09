import { describe, expect, it, vi } from "vitest";
import { createVideoJob, type CreateJobDeps } from "../lib/video-studio/create-job";
import type { PlanRequest, WrittenScript } from "../lib/video-studio/planner";
import { lockFacts } from "../lib/video-studio/locked-facts";

const request: PlanRequest = {
  idea: "Show our biryani",
  style: "story-brand",
  tier: "default",
  totalSeconds: 20,
  voiceMode: "none",
  facts: lockFacts([{ kind: "name", value: "Spice Garden" }]),
  referenceImages: 1,
};
const script: WrittenScript = {
  title: "Biryani at Spice Garden",
  caption: "Fresh biryani. Spice Garden.",
  shots: [
    { prompt: "Steam over a plate of biryani", seconds: 10, referenceIndex: 0 },
    { prompt: "A cook adds coriander", seconds: 10 },
  ],
};

function deps(over: Partial<CreateJobDeps> = {}) {
  const d = {
    planDeps: { writeScript: async () => script },
    findJobByKey: vi.fn().mockResolvedValue(null),
    charge: vi.fn().mockResolvedValue({ ok: true }),
    refund: vi.fn().mockResolvedValue(undefined),
    insertJob: vi.fn().mockResolvedValue({ id: "job-1" }),
    newId: () => "n1",
    ...over,
  } as unknown as CreateJobDeps & { charge: ReturnType<typeof vi.fn>; refund: ReturnType<typeof vi.fn>; insertJob: ReturnType<typeof vi.fn>; findJobByKey: ReturnType<typeof vi.fn> };
  return d;
}
const input = { userId: "u1", request, referenceUrls: ["https://store/ref0.jpg"], scheduledFor: new Date("2026-12-20T12:00:00Z"), idempotencyKey: "k1" };

describe("createVideoJob", () => {
  it("charges once, saves the job with its shots and the first frame", async () => {
    const d = deps();
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: true, jobId: "job-1", duplicate: false });
    expect(d.charge).toHaveBeenCalledTimes(1);
    const [job, shots] = d.insertJob.mock.calls[0];
    expect(job.credit_ref).toBe("video:u1:k1:n1");
    expect(job.start_at).toBe("2026-12-20T06:00:00.000Z");
    expect(shots).toHaveLength(2);
    expect(shots[0].first_frame_url).toBe("https://store/ref0.jpg");
    expect(shots[1].first_frame_url).toBeNull();
  });
  it("returns the existing job and does not charge again for the same key", async () => {
    const d = deps({ findJobByKey: vi.fn().mockResolvedValue({ id: "old" }) });
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: true, jobId: "old", duplicate: true });
    expect(d.charge).not.toHaveBeenCalled();
  });
  it("does not charge when the plan fails a check", async () => {
    const d = deps({ planDeps: { writeScript: async () => ({ ...script, caption: "Visit Spise Garden" }) } });
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: false, reason: "plan" });
    expect(d.charge).not.toHaveBeenCalled();
  });
  it("saves nothing when credits are insufficient", async () => {
    const d = deps({ charge: vi.fn().mockResolvedValue({ ok: false, available: 1 }) });
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: false, reason: "insufficient_credits" });
    expect(d.insertJob).not.toHaveBeenCalled();
  });
  it("refunds exactly that charge if saving fails", async () => {
    const d = deps({ insertJob: vi.fn().mockRejectedValue(new Error("db down")) });
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: false, reason: "save_failed" });
    expect(d.refund).toHaveBeenCalledWith(expect.objectContaining({ ref: "video:u1:k1:n1" }));
  });
  it("refunds and returns the winner when a parallel request with the same key won", async () => {
    const find = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "winner" });
    const d = deps({ findJobByKey: find, insertJob: vi.fn().mockResolvedValue("duplicate") });
    const r = await createVideoJob(d, input);
    expect(r).toMatchObject({ ok: true, jobId: "winner", duplicate: true });
    expect(d.refund).toHaveBeenCalledTimes(1);
  });
});

describe("createVideoJob with a brand kit", () => {
  const asset = (id: string, kind: "dish" | "exterior" | "logo", label: string | null, used = 0) => ({ id, kind, label, url: `https://store/${id}.jpg`, times_used: used, last_used_at: null });
  const brand = {
    facts: lockFacts([{ kind: "name", value: "Spice Garden" }, { kind: "address", value: "12 MG Road, Kochi" }]),
    category: "food",
    accentHex: "e11d48",
    assets: [asset("d1", "dish", "Chicken Biryani", 2), asset("d2", "dish", "Mutton Biryani", 0), asset("e1", "exterior", null), asset("l1", "logo", null)],
  };
  it("uses the least used dish and the place photo as starting frames and marks them used", async () => {
    const used: string[][] = [];
    const d = deps({ markAssetsUsed: async (ids: string[]) => { used.push(ids); } });
    const r = await createVideoJob(d, { ...input, request: { ...request, facts: [], referenceImages: 0 }, referenceUrls: [], brand });
    expect(r).toMatchObject({ ok: true });
    const [job, shots] = d.insertJob.mock.calls[0];
    expect(shots[0].first_frame_url).toBe("https://store/d2.jpg");
    expect(job.plan.stylePack).toBe("food");
    expect(job.plan.theme.accent).toBe("E11D48");
    expect(job.plan.endCard.lines).toEqual(["Spice Garden", "12 MG Road, Kochi"]);
    expect(used).toEqual([["d2", "e1"]]); // feature and outside photo (no inside photo in this kit)
  });
  it("does not mark photos used when the job could not be saved", async () => {
    const used: string[][] = [];
    const d = deps({ insertJob: vi.fn().mockRejectedValue(new Error("db")), markAssetsUsed: async (ids: string[]) => { used.push(ids); } });
    await createVideoJob(d, { ...input, request: { ...request, facts: [], referenceImages: 0 }, referenceUrls: [], brand });
    expect(used).toEqual([]);
  });
});
