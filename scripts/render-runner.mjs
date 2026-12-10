// Render runner (runs on a GitHub Actions machine). Claims one job from the app,
// downloads its clips, renders with ffmpeg, uploads through a signed URL and reports back.
// It never sees database keys: only the cron secret and the app base URL.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { detectTempo } from "../lib/video-studio/beat.ts";
import { buildAss, buildEndCardAss, buildEndCardArgs, buildFfmpegArgs, fitClipsToDurations } from "../lib/video-studio/edit-plan.ts";

const BASE = (process.env.POSTOLL_BASE_URL || "").replace(/\/$/, "");
const SECRET = process.env.POSTOLL_CRON_SECRET || "";
if (!BASE || !SECRET) { console.error("POSTOLL_BASE_URL and POSTOLL_CRON_SECRET are required"); process.exit(1); }
const auth = { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" };

async function api(path, init) {
  const res = await fetch(`${BASE}/api/cron/video-render/${path}`, { ...init, headers: { ...auth, ...(init?.headers || {}) } });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download_${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

const claim = await api("claim", { method: "GET" });
if (!claim.ok) { console.error("claim failed", claim.status); process.exit(1); }
const { job, upload } = claim.json;
if (!job) { console.log("no render job waiting"); process.exit(0); }
console.log(`rendering job ${job.id}`);

const dir = join(process.env.RUNNER_TEMP || tmpdir(), `render-${job.id}`);
mkdirSync(dir, { recursive: true });

try {
  const plan = structuredClone(job.edit);
  let n = 0;
  const fetched = new Map(); // one download per file, even when a shot is cut into several clips
  for (const c of plan.clips) {
    if (!fetched.has(c.path)) { const f = join(dir, `clip${n++}.${c.still ? "jpg" : "mp4"}`); await download(c.path, f); fetched.set(c.path, f); }
    c.path = fetched.get(c.path);
  }
  // Real clip lengths can be shorter than planned; fit the cuts so none lands past the end of a file.
  const real = {};
  for (const f of new Set(plan.clips.filter((c) => !c.still).map((c) => c.path))) {
    const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" });
    const d = parseFloat(String(pr.stdout).trim());
    if (Number.isFinite(d) && d > 0) real[f] = d;
  }
  const fitted = fitClipsToDurations(plan, real);
  plan.clips = fitted.clips; plan.transitions = fitted.transitions;
  if (plan.voice?.path) { const f = join(dir, "voice.mp3"); await download(plan.voice.path, f); plan.voice.path = f; }
  if (plan.music?.path) { const f = join(dir, "music.mp3"); await download(plan.music.path, f); plan.music.path = f; }

  // Line the music up with the cuts: find its real tempo and first beat, then start it on the beat at the target tempo.
  if (plan.music?.path && plan.bpm) {
    const raw = spawnSync("ffmpeg", ["-v", "error", "-i", plan.music.path, "-t", "25", "-ac", "1", "-ar", "11025", "-f", "f32le", "-"], { maxBuffer: 1 << 28 }).stdout;
    if (raw && raw.length > 44100) {
      const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4)));
      const r = detectTempo(x, 11025);
      let bpm = r.bpm;
      if (Math.abs(bpm / plan.bpm - 2) < 0.1) bpm /= 2; else if (Math.abs(bpm / plan.bpm - 0.5) < 0.05) bpm *= 2;
      if (r.confidence > 0.4 && Math.abs(bpm / plan.bpm - 1) < 0.1) {
        plan.music.startSec = r.firstBeatSec; plan.music.tempo = Number((plan.bpm / bpm).toFixed(4));
        console.log(`music: ${bpm} BPM found, target ${plan.bpm}, first beat ${r.firstBeatSec}s`);
      } else console.log(`music: tempo not clear (${r.bpm} BPM, confidence ${r.confidence.toFixed(2)}), using it as is`);
    }
  }

  const fontsDir = process.env.FONTS_DIR || join(process.cwd(), "assets", "fonts");
  if (plan.endCard?.lines?.length) {
    const cardAss = join(dir, "endcard.ass");
    const cardOut = join(dir, "endcard.mp4");
    writeFileSync(cardAss, buildEndCardAss(plan.endCard, plan.width, plan.height));
    const cr = spawnSync("ffmpeg", buildEndCardArgs(plan.endCard, { width: plan.width, height: plan.height, fps: plan.fps, assPath: cardAss, fontsDir, outPath: cardOut }), { stdio: ["ignore", "inherit", "inherit"] });
    if (cr.status !== 0 || !existsSync(cardOut)) throw new Error(`endcard_exit_${cr.status}`);
    plan.clips.push({ path: cardOut, inSec: 0, outSec: plan.endCard.seconds, hasAudio: false });
  }

  const assPath = join(dir, "captions.ass");
  writeFileSync(assPath, buildAss(plan));
  const outPath = join(dir, "final.mp4");
  const build = buildFfmpegArgs(plan, { assPath, fontsDir, outPath });
  const args = build.args ?? build;
  const r = spawnSync("ffmpeg", args, { stdio: ["ignore", "inherit", "inherit"] });
  if (r.status !== 0 || !existsSync(outPath)) throw new Error(`ffmpeg_exit_${r.status}`);

  const form = new FormData();
  form.append("cacheControl", "3600");
  form.append("", new Blob([readFileSync(outPath)], { type: "video/mp4" }));
  const up = await fetch(upload.signedUrl, { method: "PUT", body: form });
  if (!up.ok) throw new Error(`upload_${up.status}`);

  const done = await api("complete", { method: "POST", body: JSON.stringify({ jobId: job.id, worker: job.worker }) });
  if (!done.ok) throw new Error(`complete_${done.status}`);
  console.log(`job ${job.id} ready`);
  // Quality review (report only, best effort): a contact sheet of the finished video goes to the app, which asks Claude.
  try {
    const dur = parseFloat(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", outPath], { encoding: "utf8" }).stdout);
    if (dur > 0) {
      const rows = Math.min(6, Math.max(1, Math.ceil(dur / 0.5 / 6)));
      const sheetPath = join(dir, "review-sheet.jpg");
      const sr = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", outPath, "-vf", `fps=2,scale=270:-1,tile=6x${rows}`, "-frames:v", "1", "-q:v", "3", sheetPath]);
      if (sr.status === 0 && existsSync(sheetPath)) {
        const rv = await api("review", { method: "POST", body: JSON.stringify({ jobId: job.id, durationSec: dur, sheet: readFileSync(sheetPath).toString("base64") }), signal: AbortSignal.timeout(70000) });
        console.log("review:", rv.ok ? JSON.stringify(rv.json) : `skipped (${rv.status})`);
      }
    }
  } catch (e) { console.log("review skipped:", e instanceof Error ? e.message : String(e)); }
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error("render failed:", msg);
  await api("fail", { method: "POST", body: JSON.stringify({ jobId: job.id, worker: job.worker, error: msg }) });
  process.exit(1);
}
