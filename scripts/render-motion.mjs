// Draws a motion plan to an mp4. Usage: node scripts/render-motion.mjs plan.json out.mp4 [music.mp3]
// A plan folder may hold voice files and pictures next to plan.json; each scene can name them as
// "voice" and "image" (file names inside that folder). Only our own code writes those two fields.
// Uses a headless browser to draw every frame (so every language is shaped correctly), then ffmpeg joins them.
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { parseMotionPlan } from "../lib/video-studio/motion/plan.ts";
import { buildMotionHtml } from "../lib/video-studio/motion/html.ts";

const [planPath, outPath, music] = process.argv.slice(2);
const folder = dirname(planPath);
const raw = JSON.parse(readFileSync(planPath, "utf8"));
const plan = parseMotionPlan(raw, raw.language || "en");
if (!plan) { console.error("Plan is not usable"); process.exit(1); }
// parseMotionPlan drops scenes it cannot use, so match raw scenes by position among the kept ones.
const usable = (raw.scenes || []).filter((s) => s && typeof s === "object");
const safeName = (n) => typeof n === "string" && /^[A-Za-z0-9_.-]+$/.test(n) ? n : null;
const mimeOf = (f) => (/\.jpe?g$/i.test(f) ? "image/jpeg" : "image/png");
const voices = [];
plan.scenes.forEach((s, i) => {
  const r = usable[i] || {};
  const img = safeName(r.image), vo = safeName(r.voice);
  if (Array.isArray(r.wordStarts) && r.wordStarts.every((x) => typeof x === "number" && x >= 0 && x < 60)) s.wordStarts = r.wordStarts;
  if (img && existsSync(join(folder, img))) s.image = `data:${mimeOf(img)};base64,` + readFileSync(join(folder, img)).toString("base64");
  voices.push(vo && existsSync(join(folder, vo)) ? join(folder, vo) : null);
});
const dir = join(tmpdir(), `motion-${Date.now()}`); mkdirSync(dir, { recursive: true });
const html = join(dir, "scene.html"); writeFileSync(html, buildMotionHtml(plan));
const fps = 30;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
await page.goto("file://" + html); await page.waitForTimeout(500);
const total = await page.evaluate(() => window.TOTAL);
const n = Math.round(total * fps);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await page.evaluate((t) => window.setT(t), i / fps);
  await page.screenshot({ path: join(dir, `f${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 92 });
}
await browser.close();

// Gemini voices end with a short loud click. Cut the last 0.2 s and fade out so no scratch is heard after a line.
function cleanTail(file) {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const d = Number(String(r.stdout).trim());
  if (!(d > 0.6)) return "";
  const end = (d - 0.2).toFixed(3);
  return `atrim=end=${end},afade=t=out:st=${(d - 0.24).toFixed(3)}:d=0.04,`;
}

// Voice track: each scene's voice starts a little after the scene starts; silence fills the rest.
let voiceTrack = null;
if (voices.some(Boolean)) {
  const inputs = [], filters = [];
  let start = 0, k = 0;
  plan.scenes.forEach((s, i) => {
    if (voices[i]) { inputs.push("-i", voices[i]); filters.push(`[${k}:a]aresample=24000,${cleanTail(voices[i])}adelay=${Math.round((start + 0.25) * 1000)}:all=1[v${k}]`); k++; }
    start += s.seconds;
  });
  const mix = filters.join(";") + ";" + Array.from({ length: k }, (_, j) => `[v${j}]`).join("") + `amix=inputs=${k}:normalize=0:dropout_transition=0[vo]`;
  voiceTrack = join(dir, "voice.wav");
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", mix, "-map", "[vo]", "-t", String(total), voiceTrack], { stdio: "inherit" });
  if (r.status !== 0) voiceTrack = null;
}
const args = ["-y", "-v", "error", "-framerate", String(fps), "-i", join(dir, "f%05d.jpg")];
const hasV = !!voiceTrack, hasM = !!(music && existsSync(music));
if (hasV) args.push("-i", voiceTrack);
if (hasM) args.push("-i", music);
// Music: loops to fit, fades in and out, and dips under the voice so words stay clear.
const fadeOut = Math.max(0, total - 1.8);
if (hasV && hasM) args.push("-filter_complex", `[2:a]aloop=loop=-1:size=2000000000,atrim=0:${total},afade=t=in:d=0.6,afade=t=out:st=${fadeOut}:d=1.6,volume=0.5[m];[1:a]asplit=2[vk][vm];[m][vk]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=450:makeup=1[md];[vm][md]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-3[a]`, "-map", "0:v", "-map", "[a]");
else if (hasV || hasM) args.push("-af", "loudnorm=I=-14:TP=-3", "-map", "0:v", "-map", "1:a");
args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20", "-t", String(total), "-movflags", "+faststart");
if (hasV || hasM) args.push("-c:a", "aac", "-b:a", "160k");
args.push(outPath);
const r = spawnSync("ffmpeg", args, { stdio: "inherit" });
rmSync(dir, { recursive: true, force: true });
console.log(`${n} frames, ${total.toFixed(1)} s, drawn in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${basename(outPath)}`);
process.exit(r.status ?? 1);
