import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { createClient } from "@/lib/supabase/server";
import { validateSafetyText } from "@/lib/safety-guardrail";
import { alignNextSceneToRenderedClip, scoreCompletedVideo, type ManagedScene } from "@/lib/ai-director/production-manager";

const STORAGE_BUCKET = process.env.SUPABASE_MEDIA_BUCKET || "reels";
const SPEED_FACTOR = 1.08;

function getFfmpegBinary(): string | null {
  const candidates = [
    typeof ffmpegPath === "string" ? ffmpegPath : "",
    path.join(process.cwd(), "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"),
    "/var/task/node_modules/ffmpeg-static/ffmpeg",
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore path check error
    }
  }
  return null;
}

async function ensureStorageBucketExists(): Promise<string> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return STORAGE_BUCKET;

  const { createClient: createAdminClient } = await import("@supabase/supabase-js");
  const admin = createAdminClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: buckets } = await admin.storage.listBuckets();
  const exists = Array.isArray(buckets) && buckets.some((b) => b.name === STORAGE_BUCKET);
  if (!exists) {
    const { error: createErr } = await admin.storage.createBucket(STORAGE_BUCKET, {
      public: true,
    });
    if (createErr && Array.isArray(buckets) && buckets.length > 0) {
      return buckets[0].name;
    }
  }
  return STORAGE_BUCKET;
}

async function uploadBufferToStorage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  objectPath: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  const bucketName = await ensureStorageBucketExists();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let storageClient:
    | Awaited<ReturnType<typeof createClient>>
    | ReturnType<typeof import("@supabase/supabase-js").createClient> = supabase;

  if (url && serviceKey) {
    const { createClient: createAdminClient } = await import("@supabase/supabase-js");
    storageClient = createAdminClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  const { error } = await storageClient.storage
    .from(bucketName)
    .upload(objectPath, buffer, {
      contentType,
      upsert: true,
    });

  if (error) {
    throw new Error(`Storage upload failed (${objectPath}): ${error.message}`);
  }

  const { data } = storageClient.storage.from(bucketName).getPublicUrl(objectPath);
  return data.publicUrl;
}

function extractLastFramePng(ffmpegBin: string, videoFile: string, outPng: string): void {
  execFileSync(
    ffmpegBin,
    ["-y", "-sseof", "-0.1", "-i", videoFile, "-frames:v", "1", "-q:v", "2", outPng],
    { stdio: "pipe" }
  );
}

function hasAudioStream(ffmpegBin: string, videoFile: string): boolean {
  try {
    execFileSync(
      ffmpegBin,
      ["-i", videoFile, "-map", "0:a:0", "-f", "null", "-"],
      { stdio: "pipe" }
    );
    return true;
  } catch {
    return false;
  }
}

function stitchAndSpeedTuneClips(params: {
  ffmpegBin: string;
  clipPaths: string[];
  targetSeconds: 15 | 30;
  workDir: string;
}): string {
  const { ffmpegBin, clipPaths, targetSeconds, workDir } = params;
  const concatListPath = path.join(workDir, "concat.txt");
  const rawMergedPath = path.join(workDir, "merged_raw.mp4");
  const finalOutPath = path.join(workDir, "final_reel.mp4");

  const listContent = clipPaths
    .map((p) => `file '${p.replace(/\\/g, "/")}'`)
    .join("\n");
  fs.writeFileSync(concatListPath, listContent, "utf8");

  execFileSync(
    ffmpegBin,
    [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatListPath,
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      rawMergedPath,
    ],
    { stdio: "pipe" }
  );

  const audioPresent = hasAudioStream(ffmpegBin, rawMergedPath);
  const videoFilter = `setpts=PTS/${SPEED_FACTOR}`;
  const args = ["-y", "-i", rawMergedPath];

  if (audioPresent) {
    args.push(
      "-vf",
      videoFilter,
      "-af",
      `atempo=${SPEED_FACTOR}`,
      "-t",
      String(targetSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "20",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      finalOutPath
    );
  } else {
    args.push(
      "-vf",
      videoFilter,
      "-an",
      "-t",
      String(targetSeconds),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "20",
      finalOutPath
    );
  }

  execFileSync(ffmpegBin, args, { stdio: "pipe" });
  return finalOutPath;
}

export async function POST(req: NextRequest) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "postoll-stitch-"));
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const jobId = String(body?.jobId || "");
    const selectedAccountIds: string[] = Array.isArray(body?.targetAccountIds)
      ? body.targetAccountIds.map(String)
      : [];

    if (!jobId) {
      return NextResponse.json({ error: "'jobId' is required" }, { status: 400 });
    }

    const { data: job, error: jobErr } = await supabase
      .from("generation_jobs")
      .select("*")
      .eq("id", jobId)
      .eq("user_id", user.id)
      .single();

    if (jobErr || !job) {
      return NextResponse.json({ error: "Generation job not found" }, { status: 404 });
    }

    if (job.approval_status === "pending_approval") {
      return NextResponse.json(
        { error: "Script approval required before combining and publishing clips." },
        { status: 409 }
      );
    }

    const storyboard = job.storyboard_json || {};
    const isStaticImageMode =
      String((storyboard as Record<string, unknown>)?.content_format || "").toLowerCase() === "image" ||
      String((job as Record<string, unknown>)?.content_format || "").toLowerCase() === "image" ||
      String((job as Record<string, unknown>)?.content_type || "").toLowerCase() === "image";
    let workflowRefImageUrl: string | null =
      Array.isArray(storyboard.referenceAssets) &&
      typeof storyboard.referenceAssets[0]?.url === "string"
        ? storyboard.referenceAssets[0].url
        : null;

    if (!workflowRefImageUrl && job.workflow_id) {
      const { data: wfRow } = await supabase
        .from("workflows")
        .select("reference_assets, reference_image_url, character_image_url, product_image_url")
        .eq("id", job.workflow_id)
        .maybeSingle();
      if (wfRow) {
        const assets = Array.isArray(wfRow.reference_assets) ? wfRow.reference_assets : [];
        const firstAsset = assets.find(
          (a: { kind?: string; url?: string }) =>
            a?.kind !== "style_example" && typeof a?.url === "string" && a.url.length > 0
        );
        workflowRefImageUrl =
          firstAsset?.url ||
          wfRow.character_image_url ||
          wfRow.product_image_url ||
          wfRow.reference_image_url ||
          null;
      }
    }
    const scenes = Array.isArray(storyboard.scenes) ? storyboard.scenes : [];
    const targetSeconds: 15 | 30 =
      Number(job.duration_seconds || storyboard.duration_seconds) === 30 ? 30 : 15;
    const desiredClips = targetSeconds === 30 ? 4 : 2;
    const activeScenes =
      scenes.length > 0
        ? scenes.slice(0, desiredClips)
        : Array.from({ length: desiredClips }, (_, idx) => ({
            sceneNumber: idx + 1,
            visualPrompt: storyboard.hook || storyboard.angleSummary || "Continue scene smoothly",
            narrationOrOverlayText: storyboard.voiceoverScript || "",
          }));

    const combinedScript = activeScenes
      .map(
        (
          s: { narration?: string; narrationOrOverlayText?: string; visualPrompt?: string },
          i: number
        ) =>
          `Clip ${i + 1}: ${s.narration || s.narrationOrOverlayText || ""} (${s.visualPrompt || ""})`
      )
      .join("\n");

    const safety = validateSafetyText(
      `${storyboard.caption || ""}\n${combinedScript}`
    );
    if (!safety.allowed) {
      return NextResponse.json({ error: safety.reason }, { status: 400 });
    }

        if (isStaticImageMode) {
      let staticImageUrl =
        typeof (storyboard as Record<string, unknown>)?.imageUrl === "string" &&
        String((storyboard as Record<string, unknown>).imageUrl).startsWith("http")
          ? String((storyboard as Record<string, unknown>).imageUrl)
          : typeof job.final_video_url === "string" && job.final_video_url.startsWith("http")
          ? job.final_video_url
          : workflowRefImageUrl;

      if (!staticImageUrl) {
        const firstScenePrompt =
          Array.isArray(storyboard.scenes) && storyboard.scenes[0]
            ? String((storyboard.scenes[0] as Record<string, unknown>).visualPrompt || "")
            : "";
        const imgRes = await fetch(`${req.nextUrl.origin}/api/generate-image`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(req.headers.get("cookie") ? { cookie: req.headers.get("cookie")! } : {}),
          },
          body: JSON.stringify({
            prompt:
              firstScenePrompt ||
              storyboard.hook ||
              storyboard.angleSummary ||
              job.prompt ||
              "Clean high-resolution social media post visual",
            aspectRatio:
              typeof storyboard.aspectRatio === "string" ? storyboard.aspectRatio : "4:5",
          }),
        });
        if (imgRes.ok) {
          const imgJson = await imgRes.json().catch(() => ({}));
          if (typeof imgJson?.imageUrl === "string" && imgJson.imageUrl.startsWith("http")) {
            staticImageUrl = imgJson.imageUrl;
          } else if (typeof imgJson?.url === "string" && imgJson.url.startsWith("http")) {
            staticImageUrl = imgJson.url;
          }
        }
      }

      if (!staticImageUrl) {
        return NextResponse.json(
          { error: "Unable to generate or resolve an image URL for this static image post." },
          { status: 422 }
        );
      }

      const uploadedStaticUrl = await uploadBufferToStorage(
        supabase,
        `published-images/${user.id}/${job.id}-${Date.now()}.png`,
        await (await fetch(staticImageUrl)).arrayBuffer().then((b) => Buffer.from(b)),
        "image/png"
      ).catch(() => staticImageUrl!);

      const { data: updatedImageJob } = await supabase
        .from("generation_jobs")
        .update({
          status: "completed",
          approval_status: "approved",
          final_video_url: uploadedStaticUrl,
          storyboard_json: {
            ...storyboard,
            content_format: "image",
            imageUrl: uploadedStaticUrl,
          },
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("user_id", user.id)
        .select("*")
        .single();

      return NextResponse.json({
        ok: true,
        mode: "image",
        finalMediaUrl: uploadedStaticUrl,
        job: updatedImageJob || { ...job, final_video_url: uploadedStaticUrl },
      });
    }

const ffmpegBin = getFfmpegBinary();
    const clipPaths: string[] = [];
    const stitchedClips: Array<Record<string, unknown>> = [];
    let previousFrameUrl: string | null = null;

    const origin = req.nextUrl.origin;
    const cookieHeader = req.headers.get("cookie") || "";

    for (let idx = 0; idx < activeScenes.length; idx++) {
      let sc = activeScenes[idx] as Record<string, unknown>;
      if (idx > 0 && previousFrameUrl) {
        const aligned = await alignNextSceneToRenderedClip({
          previousFrameUrl,
          previousScene: activeScenes[idx - 1] as ManagedScene,
          nextScene: sc as unknown as ManagedScene,
          coreIdea: job.prompt || storyboard.angleSummary || "",
          voiceEnabled: storyboard.voiceAndDialogueToggleState !== "DISABLED",
        });
        sc = { ...sc, ...aligned };
        activeScenes[idx] = sc;
      }
      const sceneNum = Number(sc.sceneNumber) || idx + 1;
      let clipUrl = typeof sc.videoUrl === "string" && sc.videoUrl.startsWith("http")
        ? sc.videoUrl
        : null;

      if (!clipUrl) {
        const genRes = await fetch(`${origin}/api/generate-reel`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookieHeader ? { cookie: cookieHeader } : {}),
          },
          body: JSON.stringify({
            plan: {
              originalRequest: job.prompt || storyboard.angleSummary || "",
              title: storyboard.hook || "Postoll Reel",
              concept: storyboard.angleSummary || "",
              reelProduction: {
                ...storyboard,
                scenes: activeScenes,
              },
            },
            scene: {
              scene: sceneNum,
              description: String(sc.visualPrompt || sc.description || ""),
              duration: "8 seconds",
            },
            reelDuration: String(targetSeconds) as "15" | "30",
            aspectRatio: job.aspect_ratio || "9:16",
            hasReferenceImage: Boolean(workflowRefImageUrl || storyboard.characterAndVisualAnchor),
            referenceImageUrl: workflowRefImageUrl,
            previousFrameUrl,
            voiceAndDialogueEnabled: storyboard.voiceAndDialogueToggleState !== "DISABLED",
          }),
        });

        const genJson = await genRes.json();
        if (!genRes.ok || !genJson?.video?.url) {
          throw new Error(genJson?.error || `Failed to generate scene ${sceneNum}.`);
        }
        clipUrl = String(genJson.video.url);
      }

      const clipFile = path.join(workDir, `clip-${sceneNum}.mp4`);
      const clipDownload = await fetch(clipUrl);
      if (!clipDownload.ok) {
        throw new Error(`Failed to download clip ${sceneNum} from ${clipUrl}`);
      }
      const clipBuffer = Buffer.from(await clipDownload.arrayBuffer());
      fs.writeFileSync(clipFile, clipBuffer);
      clipPaths.push(clipFile);

      const storedClipUrl = await uploadBufferToStorage(
        supabase,
        `${user.id}/${jobId}/clip-${sceneNum}.mp4`,
        clipBuffer,
        "video/mp4"
      );

      if (ffmpegBin) {
        try {
          const lastFrameFile = path.join(workDir, `clip-${sceneNum}-last.png`);
          extractLastFramePng(ffmpegBin, clipFile, lastFrameFile);
          const frameBuffer = fs.readFileSync(lastFrameFile);
          previousFrameUrl = await uploadBufferToStorage(
            supabase,
            `${user.id}/${jobId}/frame-${sceneNum}-end.png`,
            frameBuffer,
            "image/png"
          );
        } catch {
          previousFrameUrl = null;
        }
      } else {
        previousFrameUrl = null;
      }

      stitchedClips.push({
        clipIndex: idx,
        sceneNumber: sceneNum,
        durationSeconds: 8,
        visualPrompt: String(sc.visualPrompt || sc.description || ""),
        narration: String(sc.narration || sc.narrationOrOverlayText || ""),
        mediaUrl: storedClipUrl,
        lastFrameUrl: previousFrameUrl,
        combinedOrder: idx + 1,
      });
    }

    let finalVideoUrl: string;
    if (ffmpegBin && clipPaths.length > 0) {
      const finalLocalPath = stitchAndSpeedTuneClips({
        ffmpegBin,
        clipPaths,
        targetSeconds,
        workDir,
      });
      const finalBuffer = fs.readFileSync(finalLocalPath);
      finalVideoUrl = await uploadBufferToStorage(
        supabase,
        `${user.id}/${jobId}/final-${targetSeconds}s.mp4`,
        finalBuffer,
        "video/mp4"
      );
    } else {
      const firstClip = stitchedClips[0] as { mediaUrl?: string } | undefined;
      if (!firstClip?.mediaUrl) {
        throw new Error("No video clips were generated to publish.");
      }
      finalVideoUrl = firstClip.mediaUrl;
    }

    const accountIdsToUse =
      selectedAccountIds.length > 0
        ? selectedAccountIds
        : Array.isArray(job.target_account_ids)
        ? job.target_account_ids
        : [];

    const hasRealMedia = Boolean(finalVideoUrl && finalVideoUrl.startsWith("http"));
    const nextJobStatus = hasRealMedia ? "published" : "ready_for_review";
    const nextContentStatus = hasRealMedia ? "published" : "draft";

    const { data: updatedJob, error: updErr } = await supabase
      .from("generation_jobs")
      .update({
        final_video_url: finalVideoUrl,
        approval_status: hasRealMedia ? "approved" : "pending_media",
        status: nextJobStatus,
        target_account_ids: accountIdsToUse,
        clips_json: stitchedClips,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId)
      .select("*")
      .single();

    if (updErr) {
      throw new Error(updErr.message);
    }

    if (job.output_post_id) {
      await supabase
        .from("content")
        .update({
          image_url: finalVideoUrl,
          status: nextContentStatus,
          approval_status: hasRealMedia ? "approved" : "pending_review",
          target_account_ids: accountIdsToUse,
        })
        .eq("id", job.output_post_id)
        .eq("user_id", user.id);
    }

    const scorecard = await scoreCompletedVideo({
      coreIdea: job.prompt || storyboard.angleSummary || "",
      storyboard: { ...storyboard, scenes: activeScenes },
      stitchedClipCount: stitchedClips.length,
      hasFinalVideo: hasRealMedia,
    });

    await supabase
      .from("generation_jobs")
      .update({
        storyboard_json: {
          ...storyboard,
          scenes: activeScenes,
          managerScorecard: scorecard,
        },
      })
      .eq("id", jobId);

    if (job.workflow_id && scorecard.improvementsForNextRun) {
      const { data: wfData } = await supabase
        .from("workflows")
        .select("recent_angles")
        .eq("id", job.workflow_id)
        .maybeSingle();
      const existingAngles = Array.isArray(wfData?.recent_angles) ? wfData.recent_angles : [];
      const nextAngles = [
        ...existingAngles,
        {
          date: new Date().toISOString().slice(0, 10),
          hook: `[Manager Score ${scorecard.overallScore}/10] ${storyboard.hook || "Video Run"}`,
          angleSummary: scorecard.improvementsForNextRun,
        },
      ].slice(-30);
      await supabase
        .from("workflows")
        .update({ recent_angles: nextAngles })
        .eq("id", job.workflow_id);
    }

    return NextResponse.json({
      ok: true,
      hasRealMedia,
      finalVideoUrl,
      speedFactor: SPEED_FACTOR,
      targetSeconds,
      job: updatedJob,
      stitchedClipCount: stitchedClips.length,
      publishedAccountIds: accountIdsToUse,
      managerScorecard: scorecard,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to stitch and publish.";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}


