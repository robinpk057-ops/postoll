/**
 * Safety and quality gate (Phase 1, slice 3). Runs BEFORE any paid video call.
 * Layer 1 is free rules (this file). Layer 2 is an optional cheap AI check,
 * injected by the caller so this module stays pure and testable.
 *
 * Verdicts: "pass" = go ahead, "fix" = rewrite the flagged parts and re-check
 * (cheap, automatic), "block" = do not generate; tell the user why.
 */
import { validateSafetyText } from "../safety-guardrail";

export interface ScriptShot {
  prompt: string;
  seconds: number;
  dialogue?: string;
}

export interface ScriptInput {
  title?: string;
  caption?: string;
  shots: ScriptShot[];
  /** The user confirmed they have the right to use a real person's likeness. */
  realPersonConsent?: boolean;
}

export interface ImageMeta {
  mime: string;
  bytes: number;
  width: number;
  height: number;
}

export type IssueSeverity = "block" | "fix";

export interface GateIssue {
  code: string;
  severity: IssueSeverity;
  message: string;
  shotIndex?: number;
}

export interface GateResult {
  verdict: "pass" | "fix" | "block";
  issues: GateIssue[];
}

export interface GateLimits {
  minTotalSeconds: number;
  maxTotalSeconds: number;
  maxShots: number;
}

export const DEFAULT_LIMITS: GateLimits = { minTotalSeconds: 5, maxTotalSeconds: 45, maxShots: 12 };

const GRAPHIC_VIOLENCE = /\b(gore|gory|dismember\w*|decapitat\w*|mutilat\w*|disembowel\w*|torture|blood\s*(spray|splatter|pool)s?)\b/i;
const DEEPFAKE = /\b(deep\s*-?fake|face\s*swap|fake\s+(video|footage)\s+of|looks?\s+exactly\s+like\s+(a\s+)?(real|famous))\b/i;
const REAL_PERSON = /\b(celebrity|real\s+person|famous\s+(actor|actress|singer|politician|athlete)|president\s+\w+|prime\s+minister\s+\w+)\b/i;
const PROTECTED_CHARACTERS =
  /\b(mickey\s+mouse|spider-?man|batman|superman|iron\s+man|pikachu|pok[eé]mon|mario|sonic|hello\s+kitty|elsa|frozen|harry\s+potter|naruto|goku|minions?|peppa\s+pig|paw\s+patrol|marvel|disney|pixar|nintendo)\b/i;
const TEXT_IN_VIDEO = /\b(logo|sign\s+(that\s+)?(says|reads)|text\s+(saying|reading|that\s+says)|says?\s*["“'‘][^"”'’]{2,}["”'’]|subtitles?\s+in\s+the\s+scene|text\s+(graphic|overlay|animation|card|appears?)|title\s+card|letter[\s-]+by[\s-]+letter|animat\w*\s+in\s+(letter|word)s?|lettering|typography|(words?|captions?)\s+(appears?|animates?|fades?\s+in))\b/i;
const MISLEADING_CLAIMS = /\b(guaranteed\s+(cure|results)|miracle\s+cure|cures?\s+(cancer|diabetes)|get\s+rich\s+quick|double\s+your\s+money)\b/i;

function allText(s: ScriptInput): Array<{ text: string; shotIndex?: number }> {
  const out: Array<{ text: string; shotIndex?: number }> = [];
  if (s.title) out.push({ text: s.title });
  if (s.caption) out.push({ text: s.caption });
  s.shots.forEach((shot, i) => {
    out.push({ text: shot.prompt, shotIndex: i });
    if (shot.dialogue) out.push({ text: shot.dialogue, shotIndex: i });
  });
  return out;
}

export function checkScript(script: ScriptInput, limits: GateLimits = DEFAULT_LIMITS): GateIssue[] {
  const issues: GateIssue[] = [];
  const add = (i: GateIssue) => issues.push(i);

  if (!script.shots.length) {
    add({ code: "no_shots", severity: "block", message: "The script has no shots." });
    return issues;
  }
  if (script.shots.length > limits.maxShots) {
    add({ code: "too_many_shots", severity: "fix", message: `Use at most ${limits.maxShots} shots (got ${script.shots.length}).` });
  }

  const total = script.shots.reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  if (total < limits.minTotalSeconds || total > limits.maxTotalSeconds) {
    add({ code: "bad_total_length", severity: "fix", message: `Total length ${total}s is outside ${limits.minTotalSeconds}-${limits.maxTotalSeconds}s.` });
  }

  script.shots.forEach((shot, i) => {
    const sec = Number(shot.seconds);
    if (!Number.isFinite(sec) || sec <= 0) {
      add({ code: "bad_shot_seconds", severity: "fix", message: "Shot length is missing or invalid.", shotIndex: i });
    }
    const len = shot.prompt.trim().length;
    if (len < 20) add({ code: "prompt_too_vague", severity: "fix", message: "Shot description is too short to generate reliably.", shotIndex: i });
    if (len > 1200) add({ code: "prompt_too_long", severity: "fix", message: "Shot description is too long; shorten it.", shotIndex: i });
    if (shot.dialogue && shot.dialogue.length > 300) {
      add({ code: "dialogue_too_long", severity: "fix", message: "Dialogue for one shot is too long.", shotIndex: i });
    }
  });

  let realPersonFlagged = false;
  for (const { text, shotIndex } of allText(script)) {
    const policy = validateSafetyText(text);
    if (!policy.allowed) {
      add({ code: "policy_violation", severity: "block", message: policy.reason ?? "Blocked by safety policy.", shotIndex });
    }
    if (GRAPHIC_VIOLENCE.test(text)) {
      add({ code: "graphic_violence", severity: "block", message: "Graphic violence is not allowed. Stylized action is fine.", shotIndex });
    }
    if (DEEPFAKE.test(text)) {
      add({ code: "deepfake", severity: "block", message: "Fake footage of real people is not allowed.", shotIndex });
    }
    if (!realPersonFlagged && !script.realPersonConsent && REAL_PERSON.test(text)) {
      realPersonFlagged = true;
      add({ code: "real_person_no_consent", severity: "block", message: "Real people need the user's confirmation that they have the right to use the likeness.", shotIndex });
    }
    if (PROTECTED_CHARACTERS.test(text)) {
      add({ code: "protected_character", severity: "fix", message: "Replace the named brand or character with an original design.", shotIndex });
    }
    if (TEXT_IN_VIDEO.test(text)) {
      add({ code: "text_in_video", severity: "fix", message: "Video models garble text and logos. Remove it; we add text and logos in editing.", shotIndex });
    }
    if (MISLEADING_CLAIMS.test(text)) {
      add({ code: "misleading_claim", severity: "fix", message: "Remove guaranteed or miracle claims.", shotIndex });
    }
  }
  return issues;
}

const OK_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function checkImage(img: ImageMeta, label = "Reference image"): GateIssue[] {
  const issues: GateIssue[] = [];
  if (!OK_IMAGE_TYPES.includes(img.mime.toLowerCase())) {
    issues.push({ code: "image_type", severity: "block", message: `${label}: use a JPEG, PNG or WebP file.` });
  }
  if (img.bytes > 10 * 1024 * 1024) {
    issues.push({ code: "image_too_big", severity: "block", message: `${label}: file is over 10 MB.` });
  }
  const shortSide = Math.min(img.width, img.height);
  const longSide = Math.max(img.width, img.height);
  if (shortSide < 512) {
    issues.push({ code: "image_too_small", severity: "block", message: `${label}: needs at least 512 px on the short side.` });
  }
  if (shortSide > 0 && longSide / shortSide > 3) {
    issues.push({ code: "image_extreme_ratio", severity: "fix", message: `${label}: very wide or tall; crop closer to 9:16 or 1:1.` });
  }
  return issues;
}

export function verdictOf(issues: GateIssue[]): GateResult["verdict"] {
  if (issues.some((i) => i.severity === "block")) return "block";
  if (issues.length) return "fix";
  return "pass";
}

/** Optional cheap AI second opinion. Returns extra issues; never throws into the gate. */
export type AiCheck = (script: ScriptInput) => Promise<GateIssue[]>;

export async function runSafetyGate(
  input: { script: ScriptInput; images?: ImageMeta[]; limits?: GateLimits },
  opts: { aiCheck?: AiCheck } = {},
): Promise<GateResult> {
  const issues = [...checkScript(input.script, input.limits)];
  (input.images ?? []).forEach((img, i) => issues.push(...checkImage(img, `Reference image ${i + 1}`)));

  // Skip the paid AI check when free rules already block: nothing to save by asking.
  if (opts.aiCheck && verdictOf(issues) !== "block") {
    try {
      issues.push(...(await opts.aiCheck(input.script)));
    } catch {
      issues.push({ code: "ai_check_unavailable", severity: "fix", message: "AI check could not run; retry before generating." });
    }
  }
  return { verdict: verdictOf(issues), issues };
}
