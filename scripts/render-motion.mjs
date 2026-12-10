// Draws a motion plan to an mp4. Usage: node scripts/render-motion.mjs plan.json out.mp4 [voice.wav] [music.mp3]
// Uses a headless browser to draw every frame (so every language is shaped correctly), then ffmpeg joins them.
import { readFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { parseMotionPlan } from "../lib/video-studio/motion/plan.ts";
import { buildMotionHtml } from "../lib/video-studio/motion/html.ts";

const [planPath, outPath, voice, music] = process.argv.slice(2);
const plan = parseMotionPlan(JSON.parse(readFileSync(planPath, "utf8")));
if (!plan) { console.error("Plan is not usable"); process.exit(1); }
const dir = join(tmpdir(), `motion-${Date.now()}`); mkdirSync(dir, { recursive: true });
const html = join(dir, "scene.html"); (await import("node:fs")).writeFileSync(html, buildMotionHtml(plan));
const fps = 30;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
await page.goto("file://" + html); await page.waitForTimeout(400);
const total = await page.evaluate(() => window.TOTAL);
const n = Math.round(total * fps);
const t0 = Date.now();
for (let i = 0; i < n; i++) {
  await page.evaluate((t) => window.setT(t), i / fps);
  await page.screenshot({ path: join(dir, `f${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 92 });
}
await browser.close();
const args = ["-y", "-v", "error", "-framerate", String(fps), "-i", join(dir, "f%05d.jpg")];
if (voice && existsSync(voice)) args.push("-i", voice);
if (music && existsSync(music)) args.push("-i", music);
const hasV = voice && existsSync(voice), hasM = music && existsSync(music);
if (hasV && hasM) args.push("-filter_complex", `[2:a]volume=0.18[m];[1:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5[a]`, "-map", "0:v", "-map", "[a]");
else if (hasV || hasM) args.push("-af", "loudnorm=I=-14:TP=-1.5", "-map", "0:v", "-map", "1:a");
args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20", "-t", String(total), "-movflags", "+faststart");
if (hasV || hasM) args.push("-c:a", "aac", "-b:a", "160k");
args.push(outPath);
const r = spawnSync("ffmpeg", args, { stdio: "inherit" });
rmSync(dir, { recursive: true, force: true });
console.log(`${n} frames, ${total.toFixed(1)} s, drawn in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${outPath}`);
process.exit(r.status ?? 1);
