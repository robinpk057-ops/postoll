/**
 * Creates a video job: plan and check first, then charge credits, then save.
 * Pure core with injected dependencies. Rules:
 *  - nothing is charged until the plan has passed every check
 *  - the same idempotency key never creates a second job
 *  - every charge has its own reference, so a failed save refunds exactly that charge
 */
import { computeSchedule } from "./job-states";
import { planVideo, type PlanDeps, type PlanRequest, type PlanResult } from "./planner";
import { VIDEO_CAP_USD } from "./budget";
import { endCardLines } from "./locked-facts";
import { accentFor, pickStylePack } from "./style-packs";
import { pickTrend, textModeFor, extractQuote, TRENDS } from "./trends";
import { detectKind, pickKit, typeLookForPlan, rotate, KIND_MUSIC, LOOKS, TYPE_LOOKS, RHYTHMS, type ContentKind } from "./style-library";
import { briefForWriter, type DirectorBrief } from "./director/brief";
import type { DirectorInput } from "./director/director";
import { listedScenes } from "./script-writer";
import { FILLER_BELOW_SEC } from "./planner";
import { modelsForTier } from "./models";
import { pickMusic } from "./music-profiles";
import { assetBrief, chooseAssetsForVideo, orderedAssets, type BrandAsset } from "./brand-kit";
import type { LockedFact } from "./locked-facts";
import { HERO_KINDS, heroImagePrompt, heroShotIndexes, openerShotIndexes } from "./hero-image";

export interface NewJobRow {
  user_id: string;
  style: string;
  tier: "standard" | "premium";
  total_seconds: number;
  plan: Record<string, unknown>;
  scheduled_for: string;
  start_at: string;
  qc_deadline_at: string;
  deadline_at: string;
  idempotency_key: string;
  credit_ref: string;
  credits_charged: number;
  cost_cap_usd: number;
}

export interface NewShotRow {
  idx: number;
  shot_type: "video" | "image_motion";
  model: string | null;
  prompt: string;
  seconds: number;
  first_frame_url: string | null;
}

export interface CreateJobDeps {
  planDeps: PlanDeps;
  findJobByKey(userId: string, key: string): Promise<{ id: string } | null>;
  charge(p: { userId: string; credits: number; ref: string }): Promise<{ ok: true } | { ok: false; available: number }>;
  refund(p: { userId: string; credits: number; ref: string }): Promise<void>;
  /** Saves the job and all shots together. "duplicate" = another request with the same key won. */
  insertJob(job: NewJobRow, shots: NewShotRow[]): Promise<{ id: string } | "duplicate">;
  newId(): string;
  /** Marks the photos used by a saved job, so tomorrow's video picks different ones. */
  markAssetsUsed?(assetIds: string[]): Promise<void>;
  /** The AI Director: decides concept, hook, story and style choices. Returns null on any failure (the seeded pick is used). */
  director?(input: DirectorInput): Promise<DirectorBrief | null>;
  /** Names the business type from the idea in any language (used only when the English word lists find nothing). */
  classifyKind?(idea: string, businessName?: string): Promise<ContentKind>;
  /** Why the last Director call returned nothing (saved in the plan so a failure is never silent). */
  directorError?(): string | undefined;
  /** Makes one reference picture of the finished dish and returns its public URL (null on any failure: the video is then made without it). */
  heroImage?(prompt: string, key: string, userId: string): Promise<string | null>;
}

export interface CreateJobInput {
  userId: string;
  request: PlanRequest;
  /** Public URLs of the user's reference images, in the order used by shot.referenceIndex. */
  referenceUrls: string[];
  scheduledFor: Date;
  idempotencyKey: string;
  reviewMode?: boolean;
  /** A saved brand kit. Its locked facts, category and colour replace what the request carries. */
  brand?: { facts: LockedFact[]; category: string; accentHex: string | null; assets: BrandAsset[] };
  /** Notes from studying the user's reference video, when they gave one. */
  referenceNotes?: string;
  /** Notes from trend research for this kind of business. */
  trendNotes?: string[];
  /** Style ids used in this business's recent videos; the new video avoids repeating them. */
  recent?: { trend?: string[]; look?: string[]; type?: string[]; rhythm?: string[]; music?: string[] };
}

export type CreateJobResult =
  | { ok: true; jobId: string; credits: number; duplicate: boolean }
  | { ok: false; reason: "plan" | "insufficient_credits" | "save_failed"; messages: string[]; plan?: Extract<PlanResult, { ok: false }>; available?: number };

export async function createVideoJob(deps: CreateJobDeps, input: CreateJobInput): Promise<CreateJobResult> {
  const key = (input.idempotencyKey ?? "").trim();
  if (!key) return { ok: false, reason: "plan", messages: ["Missing request key."] };

  const existing = await deps.findJobByKey(input.userId, key);
  if (existing) return { ok: true, jobId: existing.id, credits: 0, duplicate: true };

  // A brand kit supplies the exact facts, the look and the real photos for this video.
  let request = input.request;
  let referenceUrls = input.referenceUrls;
  let usedAssetIds: string[] = [];
  let refKinds: string[] = [];
  if (input.brand) {
    const chosen = chooseAssetsForVideo(input.brand.assets);
    const picked = orderedAssets(chosen);
    referenceUrls = picked.map((a) => a.url);
    usedAssetIds = picked.map((a) => a.id);
    refKinds = picked.map((a) => a.kind);
    request = {
      ...request,
      facts: input.brand.facts,
      style: input.brand.category !== "default" ? input.brand.category : request.style,
      brandAccent: input.brand.accentHex ?? undefined,
      referenceImages: referenceUrls.length,
      assetBrief: assetBrief(chosen),
    };
  }

  // A trend template decides the kind of video (scene plan, text rule) before the script is written.
  const packForTrend = pickStylePack(request.style, request.idea);
  let kind = detectKind(request.style, request.idea, packForTrend.id);
  // The word lists only know English: when they find nothing, one tiny model call names the business type in any language.
  if (kind === "general" && deps.classifyKind) kind = await deps.classifyKind(request.idea, request.facts.find((f) => f.kind === "name")?.value);
  const recent = input.recent ?? {};
  let trend = pickTrend(packForTrend.id, key, recent.trend ?? [], kind, request.idea);
  let kit = pickKit(kind, key, recent, trend.tone);
  let musicId: string | undefined;
  let directorBrief: DirectorBrief | null = null;
  if (deps.director) {
    const fallbackMusic = pickMusic(packForTrend.id, key, undefined, kind).profile.id;
    directorBrief = await deps.director({
      idea: request.idea, kind, totalSeconds: request.totalSeconds, hasRealPhotos: referenceUrls.length > 0,
      businessName: request.facts.find((f) => f.kind === "name")?.value,
      referenceNotes: input.referenceNotes, trendNotes: input.trendNotes,
      recent, fallback: { trend, kit, music: fallbackMusic },
    });
    if (directorBrief) {
      // The offer template is decided by the idea itself; everything else follows the Director's checked choices.
      if (trend.id !== "offer-countdown") trend = TRENDS.find((t) => t.id === directorBrief!.trend) ?? trend;
      kit = {
        ...kit,
        look: LOOKS.find((l) => l.id === directorBrief!.look) ?? kit.look,
        type: TYPE_LOOKS.find((l) => l.id === directorBrief!.type) ?? kit.type,
        rhythm: RHYTHMS.find((l) => l.id === directorBrief!.rhythm) ?? kit.rhythm,
      };
      musicId = directorBrief.music;
    }
  }
  // No-repeat guard: whatever picked them, a style used in the recent videos is swapped for a fresh one that still fits the business.
  if (trend.id !== "offer-countdown" && recent.trend?.includes(trend.id)) trend = pickTrend(packForTrend.id, key, recent.trend, kind, request.idea);
  // Tone guard: whatever picked them, the look, font and rhythm must match the feeling of the chosen trend.
  const tone = trend.tone;
  if (tone && kit.look.tones && !kit.look.tones.includes(tone)) kit = { ...kit, look: rotate(LOOKS, kind, `${key}:look`, recent.look, tone) };
  if (tone && kit.type.tones && !kit.type.tones.includes(tone)) kit = { ...kit, type: rotate(TYPE_LOOKS, kind, `${key}:type`, recent.type, tone) };
  if (tone && kit.rhythm.tones && !kit.rhythm.tones.includes(tone)) kit = { ...kit, rhythm: rotate(RHYTHMS, kind, `${key}:rhythm`, recent.rhythm, tone) };
  if (recent.look?.includes(kit.look.id)) kit = { ...kit, look: rotate(LOOKS, kind, `${key}:look`, recent.look, tone) };
  if (recent.type?.includes(kit.type.id)) kit = { ...kit, type: rotate(TYPE_LOOKS, kind, `${key}:type`, recent.type, tone) };
  if (recent.rhythm?.includes(kit.rhythm.id)) kit = { ...kit, rhythm: rotate(RHYTHMS, kind, `${key}:rhythm`, recent.rhythm, tone) };
  if (!musicId && recent.music?.length) { const fresh = (KIND_MUSIC[kind] ?? []).filter((id) => !recent.music!.includes(id)); if (fresh.length) musicId = fresh[key.length % fresh.length]; }
  if (musicId && recent.music?.includes(musicId)) musicId = (KIND_MUSIC[kind] ?? []).find((id) => !recent.music!.includes(id)) ?? musicId;
  const directorText = directorBrief ? briefForWriter(directorBrief, { withStory: listedScenes(request.idea) < 2 }) : "";
  request = { ...request, trendBrief: [trend.brief, directorText].filter(Boolean).join("\n"), textMode: textModeFor(trend, request.idea) };

  // The closing card takes its own seconds, so the AI footage is planned for the rest (no paying for footage that is cut).
  const cardSec = request.totalSeconds <= 12 ? 2 : 2.5;
  const planRequest = endCardLines(request.facts).length ? { ...request, totalSeconds: Math.max(5, request.totalSeconds - cardSec) } : request;
  const planned = await planVideo(planRequest, deps.planDeps);
  if (!planned.ok) return { ok: false, reason: "plan", messages: planned.messages, plan: planned };

  // A quote the owner asked for is always shown: if the writer left it out, it goes on the last shot.
  if (request.textMode === "quote") {
    const q = extractQuote(request.idea);
    const shots = planned.script.shots;
    if (q && shots.length && !shots.some((s) => s.overlayText)) shots[shots.length - 1] = { ...shots[shots.length - 1], overlayText: q };
  }

  const schedule = computeSchedule(input.scheduledFor, { reviewMode: input.reviewMode });
  const ref = `video:${input.userId}:${key}:${deps.newId()}`;

  const paid = await deps.charge({ userId: input.userId, credits: planned.credits, ref });
  if (!paid.ok) {
    return { ok: false, reason: "insufficient_credits", messages: [`Not enough credits (${paid.available} available, ${planned.credits} needed).`], available: paid.available };
  }

  // Food: one picture of the finished dish is the first frame of every "finished dish" shot, so the dish stays the same.
  let heroUrl: string | null = null;
  const heroIdx = (deps.heroImage && (HERO_KINDS as readonly string[]).includes(kind) && referenceUrls.length === 0) ? heroShotIndexes(planned.script.shots) : [];
  if (heroIdx.length && deps.heroImage) {
    try { heroUrl = await deps.heroImage(heroImagePrompt(planned.script.shots[heroIdx[0]].prompt), key, input.userId); } catch { heroUrl = null; }
  }
  // The opening shots start from one opening picture too (same grill, same raw food). Only when the hero picture worked.
  let openerUrl: string | null = null;
  const openerIdx = heroUrl && deps.heroImage ? openerShotIndexes(planned.script.shots, heroIdx) : [];
  if (openerIdx.length && deps.heroImage) {
    try { openerUrl = await deps.heroImage(heroImagePrompt(planned.script.shots[openerIdx[0]].prompt), `${key}-open`, input.userId); } catch { openerUrl = null; }
  }

  const pack = pickStylePack(request.style, request.idea);
  const accent = accentFor(pack, request.brandAccent);
  // Music is chosen per video: a style for this kind of content with a seeded variation, at a known tempo.
  const music = pickMusic(pack.id, key, planned.script.musicMood, kind, musicId);
  const tier = request.tier === "premium" ? "premium" : "standard";
  const job: NewJobRow = {
    user_id: input.userId,
    style: request.style,
    tier,
    total_seconds: Math.round(request.totalSeconds),
    plan: {
      script: planned.script,
      facts: request.facts,
      voiceMode: request.voiceMode,
      estimateUsd: planned.estimateUsd,
      musicPrompt: music.prompt,
      musicBpm: music.bpm,
      stylePack: pack.id,
      trend: trend.id,
      contentKind: kind,
      ...(directorBrief?.engine ? { engine: directorBrief.engine, engineBuilt: directorBrief.engine === "footage" } : {}),
      ...(directorBrief?.language ? { language: directorBrief.language } : {}),
      ...(directorBrief ? { director: directorBrief } : deps.director ? { directorError: deps.directorError?.() ?? "no_answer" } : {}),
      look: kit.look.id,
      typeLook: typeLookForPlan(kit.type),
      typeLookId: kit.type.id,
      recipe: kit.rhythm.recipe,
      rhythmId: kit.rhythm.id,
      musicProfile: music.profile.id,
      ...(heroUrl ? { heroImage: heroUrl, heroShots: heroIdx } : {}),
      ...(openerUrl ? { openerImage: openerUrl, openerShots: openerIdx } : {}),
      textMode: request.textMode,
      theme: { accent },
      grade: kit.look.grade,
      // The closing card is drawn by the editor, only from what the user typed.
      ...(endCardLines(request.facts).length ? { endCard: { lines: endCardLines(request.facts), seconds: cardSec, accent, bg: pack.endCardBg, ...(trend.letters ? { anim: "letters" as const } : {}) } } : {}),
    },
    scheduled_for: input.scheduledFor.toISOString(),
    start_at: schedule.startAt.toISOString(),
    qc_deadline_at: schedule.qcDeadlineAt.toISOString(),
    deadline_at: schedule.deadlineAt.toISOString(),
    idempotency_key: key,
    credit_ref: ref,
    credits_charged: planned.credits,
    cost_cap_usd: tier === "premium" ? VIDEO_CAP_USD.premium : VIDEO_CAP_USD.standard,
  };
  const shots: NewShotRow[] = planned.script.shots.map((s, idx) => {
    const frame = s.referenceIndex !== undefined ? referenceUrls[s.referenceIndex] ?? null : null;
    // The first shot from a real shop-front photo keeps the photo exact (the editor pushes in on it), so a sign or logo can never be redrawn by AI.
    const isPhoto = frame !== null && (s.motion === "photo" || (idx === 0 && s.referenceIndex !== undefined && refKinds[s.referenceIndex] === "exterior"));
    return {
    idx,
    shot_type: isPhoto ? "image_motion" : "video",
    model: isPhoto ? null : s.seconds < FILLER_BELOW_SEC ? (modelsForTier("filler")[0]?.id ?? planned.modelId) : planned.modelId,
    prompt: s.prompt,
    seconds: Math.max(1, Math.round(s.seconds)),
    first_frame_url: frame ?? (heroUrl && heroIdx.includes(idx) ? heroUrl : openerUrl && openerIdx.includes(idx) ? openerUrl : null),
    };
  });

  try {
    const saved = await deps.insertJob(job, shots);
    if (saved === "duplicate") {
      // Another request with the same key won the race: give this charge back.
      await deps.refund({ userId: input.userId, credits: planned.credits, ref });
      const winner = await deps.findJobByKey(input.userId, key);
      return winner ? { ok: true, jobId: winner.id, credits: 0, duplicate: true } : { ok: false, reason: "save_failed", messages: ["Could not save the video. You were not charged."] };
    }
    if (usedAssetIds.length && deps.markAssetsUsed) {
      try { await deps.markAssetsUsed(usedAssetIds); } catch { /* rotation is best effort; the job is already saved */ }
    }
    return { ok: true, jobId: saved.id, credits: planned.credits, duplicate: false };
  } catch {
    await deps.refund({ userId: input.userId, credits: planned.credits, ref });
    return { ok: false, reason: "save_failed", messages: ["Could not save the video. You were not charged."] };
  }
}
