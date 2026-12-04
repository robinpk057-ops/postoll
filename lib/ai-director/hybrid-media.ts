import { safeFetch, getAllowedMediaHosts } from "@/lib/security/safeFetch";
import "server-only";

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkAndDeductCredits, CREDIT_COSTS, logApiCost, refundCredits } from "@/lib/billing/credits";

export interface HybridSceneInput {
  sceneNumber: number;
  startSec?: number;
  endSec?: number;
  visualPrompt?: string;
  description?: string;
  narrationOrOverlayText?: string;
  narration?: string;
  videoUrl?: string;
  imageUrl?: string;
}

function escapeAssText(raw: string): string {
  return raw
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\s+/g, " ")
    .trim();
}

function formatAssTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function buildAssCaptionsFile(params: {
  scenes: HybridSceneInput[];
  voiceoverScript?: string;
  targetSeconds: 15 | 30;
  workDir: string;
}): string | null {
  const cues: Array<{ start: number; end: number; text: string }> = [];
  const sliceCount = Math.max(1, params.scenes.length);
  const defaultSpan = params.targetSeconds / sliceCount;

  params.scenes.forEach((sc, idx) => {
    const rawLine = String(sc.narrationOrOverlayText || sc.narration || "").trim();
    if (!rawLine || /voice\s*&\s*dialogue\s*off/i.test(rawLine)) return;
    const start = typeof sc.startSec === "number" ? sc.startSec : idx * defaultSpan;
    const end =
      typeof sc.endSec === "number" && sc.endSec > start
        ? sc.endSec
        : Math.min(params.targetSeconds, start + defaultSpan);
    cues.push({ start, end, text: rawLine });
  });

  if (cues.length === 0 && params.voiceoverScript?.trim()) {
    const chunks = params.voiceoverScript
      .trim()
      .match(/[^.!?]+[.!?]?/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [params.voiceoverScript.trim()];
    const chunkSpan = params.targetSeconds / Math.max(1, chunks.length);
    chunks.forEach((chunk, i) => {
      cues.push({
        start: i * chunkSpan,
        end: Math.min(params.targetSeconds, (i + 1) * chunkSpan),
        text: chunk,
      });
    });
  }

  if (cues.length === 0) return null;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,Arial,58,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,60,60,180,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = cues.map(
    (c) =>
      `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},Default,,0,0,0,,${escapeAssText(c.text)}`
  );

  const assPath = path.join(params.workDir, "captions.ass");
  fs.writeFileSync(assPath, [...header, ...events].join("\n"), "utf8");
  return assPath;
}

export async function synthesizeElevenLabsVoiceover(params: {
  userId: string;
  scriptText: string;
  workDir: string;
}): Promise<string | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const voiceId = (process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM").trim();
  const cleanText = params.scriptText.replace(/\s+/g, " ").trim().slice(0, 1500);
  if (!apiKey || !cleanText) return null;

  const deducted = await checkAndDeductCredits({
    userId: params.userId,
    cost: CREDIT_COSTS.voiceover,
    endpoint: "/api/ai-director/stitch-publish:tts",
    provider: "elevenlabs",
    metadata: { chars: cleanText.length, voiceId },
  });
  if (!deducted.ok) return null;

  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: cleanText,
          model_id: process.env.ELEVENLABS_MODEL_ID || "eleven_turbo_v2_5",
        }),
      }
    );

    if (!res.ok) {
      throw new Error(`ElevenLabs TTS failed with HTTP ${res.status}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error("ElevenLabs returned empty audio buffer");
    }

    const outMp3 = path.join(params.workDir, "voiceover.mp3");
    fs.writeFileSync(outMp3, buf);

    const estCost = Number(((cleanText.length / 1000) * 0.04).toFixed(6));
    await logApiCost({
      userId: params.userId,
      provider: "elevenlabs:tts",
      endpoint: "/api/ai-director/stitch-publish:tts",
      estimatedCostUsd: estCost,
      creditsCharged: 0,
      metadata: { chars: cleanText.length },
    });

    return outMp3;
  } catch (err) {
    await refundCredits({
      userId: params.userId,
      amount: CREDIT_COSTS.voiceover,
      endpoint: "/api/ai-director/stitch-publish:tts",
      provider: "elevenlabs",
      reason: err instanceof Error ? err.message : "TTS synthesis failed",
    });
    return null;
  }
}

export async function generateStillClipWithZoompan(params: {
  ffmpegBin: string;
  origin: string;
  cookieHeader: string;
  userId: string;
  scene: HybridSceneInput;
  sceneIndex: number;
  aspectRatio: string;
  durationSec: number;
  referenceImageUrl: string | null;
  previousFrameUrl: string | null;
  workDir: string;
}): Promise<string> {
  let stillUrl =
    typeof params.scene.imageUrl === "string" && params.scene.imageUrl.startsWith("http")
      ? params.scene.imageUrl
      : null;

  if (!stillUrl) {
    const deducted = await checkAndDeductCredits({
      userId: params.userId,
      cost: CREDIT_COSTS.stillScene,
      endpoint: "/api/ai-director/stitch-publish:still",
      provider: "gemini_image",
      estimatedCostUsd: 0.04,
      metadata: { sceneNumber: params.scene.sceneNumber },
    });
    if (!deducted.ok) {
      throw new Error("Insufficient credits for still scene generation.");
    }

    try {
      const prompt = String(
        params.scene.visualPrompt || params.scene.description || "High-detail vertical visual frame"
      ).slice(0, 1200);

      const imgRes = await fetch(`${params.origin}/api/generate-image`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(params.cookieHeader ? { cookie: params.cookieHeader } : {}),
        },
        body: JSON.stringify({
          prompt,
          aspectRatio: params.aspectRatio,
          referenceImageUrl: params.previousFrameUrl || params.referenceImageUrl,
        }),
      });

      const imgJson = (await imgRes.json().catch(() => ({}))) as Record<string, unknown>;
      const resolvedUrl =
        typeof imgJson.imageUrl === "string" && imgJson.imageUrl.startsWith("http")
          ? imgJson.imageUrl
          : typeof imgJson.url === "string" && imgJson.url.startsWith("http")
          ? imgJson.url
          : null;

      if (!imgRes.ok || !resolvedUrl) {
        throw new Error(
          typeof imgJson.error === "string" ? imgJson.error : "Failed to generate still scene image"
        );
      }
      stillUrl = resolvedUrl;
    } catch (err) {
      await refundCredits({
        userId: params.userId,
        amount: CREDIT_COSTS.stillScene,
        endpoint: "/api/ai-director/stitch-publish:still",
        provider: "gemini_image",
        reason: err instanceof Error ? err.message : "Still image generation failed",
      });
      throw err;
    }
  }

  const rawImgPath = path.join(params.workDir, `still-${params.scene.sceneNumber}.png`);
  const dl = await safeFetch(stillUrl, { allowedHosts: getAllowedMediaHosts(), maxBytes: 20 * 1024 * 1024, timeoutMs: 15_000 });
  if (!dl.response.ok) {
    throw new Error(`Failed to download still image from ${stillUrl}`);
  }
  fs.writeFileSync(rawImgPath, dl.buffer);

  const frames = Math.max(30, Math.round(params.durationSec * 30));
  const zoomExpr =
    params.sceneIndex % 2 === 0
      ? `min(zoom+0.0012,1.15)`
      : `if(lte(zoom,1.0),1.15,max(zoom-0.0012,1.0))`;
  const panX = params.sceneIndex % 2 === 0 ? `iw/2-(iw/zoom/2)` : `iw*0.25`;
  const panY = `ih/2-(ih/zoom/2)`;

  const outMp4 = path.join(params.workDir, `still-anim-${params.scene.sceneNumber}.mp4`);
  execFileSync(
    params.ffmpegBin,
    [
      "-y",
      "-loop",
      "1",
      "-i",
      rawImgPath,
      "-vf",
      `scale=1440:-1,zoompan=z='${zoomExpr}':x='${panX}':y='${panY}':d=${frames}:s=1080x1920:fps=30,format=yuv420p`,
      "-t",
      String(params.durationSec),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "21",
      "-an",
      outMp4,
    ],
    { stdio: "pipe" }
  );

  return outMp4;
}

export async function finalizeHybridVideoWithAudioAndCaptions(params: {
  ffmpegBin: string;
  clipPaths: string[];
  targetSeconds: 15 | 30;
  speedFactor: number;
  scenes: HybridSceneInput[];
  voiceoverScript?: string;
  bgmUrl?: string | null;
  userId: string;
  workDir: string;
}): Promise<string> {
  const concatList = path.join(params.workDir, "hybrid_concat.txt");
  fs.writeFileSync(
    concatList,
    params.clipPaths.map((p) => `file '${p.replace(/\\/g, "/")}'`).join("\n"),
    "utf8"
  );

  const stitchedPath = path.join(params.workDir, "hybrid_stitched.mp4");
  execFileSync(
    params.ffmpegBin,
    [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatList,
      "-vf",
      `setpts=PTS/${params.speedFactor}`,
      "-t",
      String(params.targetSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-an",
      stitchedPath,
    ],
    { stdio: "pipe" }
  );

  const assPath = buildAssCaptionsFile({
    scenes: params.scenes,
    voiceoverScript: params.voiceoverScript,
    targetSeconds: params.targetSeconds,
    workDir: params.workDir,
  });

  const captionedPath = path.join(params.workDir, "hybrid_captioned.mp4");
  if (assPath) {
    const escapedAss = assPath.replace(/\\/g, "/").replace(/:/g, "\\:");
    execFileSync(
      params.ffmpegBin,
      [
        "-y",
        "-i",
        stitchedPath,
        "-vf",
        `ass='${escapedAss}'`,
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        captionedPath,
      ],
      { stdio: "pipe" }
    );
  } else {
    fs.copyFileSync(stitchedPath, captionedPath);
  }

  const voiceMp3Path = await synthesizeElevenLabsVoiceover({
    userId: params.userId,
    scriptText:
      params.voiceoverScript ||
      params.scenes
        .map((s) => s.narrationOrOverlayText || s.narration || "")
        .filter(Boolean)
        .join(" "),
    workDir: params.workDir,
  });

  const resolvedBgmUrl = params.bgmUrl || process.env.BGM_AUDIO_URL?.trim() || null;
  let bgmMp3Path: string | null = null;
  if (resolvedBgmUrl && resolvedBgmUrl.startsWith("http")) {
    try {
      const bgmRes = await safeFetch(resolvedBgmUrl, { allowedHosts: getAllowedMediaHosts(), maxBytes: 25 * 1024 * 1024, timeoutMs: 15_000 });
      if (bgmRes.response.ok) {
        bgmMp3Path = path.join(params.workDir, "bgm.mp3");
        fs.writeFileSync(bgmMp3Path, bgmRes.buffer);
      }
    } catch {
      bgmMp3Path = null;
    }
  }

  const finalPath = path.join(params.workDir, "final_hybrid.mp4");
  if (voiceMp3Path && bgmMp3Path) {
    execFileSync(
      params.ffmpegBin,
      [
        "-y",
        "-i",
        captionedPath,
        "-i",
        voiceMp3Path,
        "-stream_loop",
        "-1",
        "-i",
        bgmMp3Path,
        "-filter_complex",
        `[1:a]aresample=44100,atempo=${params.speedFactor},volume=1.15[vo];[2:a]aresample=44100,volume=0.22[bgm];[bgm][vo]sidechaincompress=threshold=0.04:ratio=6:attack=50:release=300[ducked];[vo][ducked]amix=inputs=2:duration=first:dropout_transition=2,loudnorm[aout]`,
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-t",
        String(params.targetSeconds),
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        finalPath,
      ],
      { stdio: "pipe" }
    );
    return finalPath;
  }

  if (voiceMp3Path) {
    execFileSync(
      params.ffmpegBin,
      [
        "-y",
        "-i",
        captionedPath,
        "-i",
        voiceMp3Path,
        "-filter_complex",
        `[1:a]aresample=44100,atempo=${params.speedFactor},loudnorm[aout]`,
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-t",
        String(params.targetSeconds),
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        finalPath,
      ],
      { stdio: "pipe" }
    );
    return finalPath;
  }

  if (bgmMp3Path) {
    execFileSync(
      params.ffmpegBin,
      [
        "-y",
        "-i",
        captionedPath,
        "-stream_loop",
        "-1",
        "-i",
        bgmMp3Path,
        "-filter_complex",
        `[1:a]aresample=44100,volume=0.25,loudnorm[aout]`,
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        "-t",
        String(params.targetSeconds),
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        finalPath,
      ],
      { stdio: "pipe" }
    );
    return finalPath;
  }

  return captionedPath;
}
