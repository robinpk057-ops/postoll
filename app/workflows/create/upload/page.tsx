"use client";

import { useRouter } from "next/navigation";
import AppShell from "../../../AppShell";
import { useWorkflow } from "../context";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { cleanHashtags } from "@/lib/content/autoCaption";

export default function UploadContentPage() {
  const router = useRouter();
  const supabase = createClient();

  const { workflow, updateWorkflow } = useWorkflow();

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!uploading) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [uploading]);

  const MAX_UPLOAD_MB = 50;

  const autoCaption = Boolean(workflow.autoCaption);
  const contentIdea = workflow.contentIdea ?? "";
  const ideaReady = contentIdea.trim().length >= 10;

  async function previewFirstCaption() {
    if (workflow.captionGenerated) return; // one AI caption per workflow
    setAiError("");
    setAiLoading(true);
    try {
      const res = await fetch("/api/ai/caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: contentIdea, contentType: "post" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Generate failed");
      }
      const tags = cleanHashtags(data.hashtags)
        .map((t) => `#${t}`)
        .join(" ");
      updateWorkflow({
        uploadDescription: [data.caption, tags].filter(Boolean).join("\n\n"),
        captionGenerated: true,
      });
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "Generate failed");
    } finally {
      setAiLoading(false);
    }
  }

  const selectedFile = workflow.uploadFiles?.[0] ?? null;

  const canContinue =
    Boolean(selectedFile) &&
    Boolean((workflow.name || "").trim()) &&
    workflow.uploadDescription.trim().length > 0 &&
    (!workflow.autoCaption || (workflow.contentIdea ?? "").trim().length >= 10) &&
    (!workflow.fixedLineEnabled || (workflow.fixedLine ?? "").trim().length > 0);

  function handleSingleFile(file: File | undefined) {
    if (!file) return;
    setUploadError("");
    updateWorkflow({ uploadFiles: [file] });
  }

  function removeFile() {
    setUploadError("");
    updateWorkflow({ uploadFiles: [] });
  }

  async function continueNext() {
    if (!canContinue || uploading || !selectedFile) {
      return;
    }

    if (
      typeof selectedFile !== "string" &&
      selectedFile.size > MAX_UPLOAD_MB * 1024 * 1024
    ) {
      setUploadError(
        `This file is ${(selectedFile.size / 1024 / 1024).toFixed(1)} MB. The maximum is ${MAX_UPLOAD_MB} MB. Please choose a smaller or shorter file.`
      );
      return;
    }

    try {
      setUploading(true);
      setUploadError("");

      let finalUrl: string;

      if (typeof selectedFile === "string") {
        finalUrl = selectedFile;
      } else {
        const fileExt = selectedFile.name.split(".").pop();
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`;
        const filePath = `videos/${fileName}`;

        // Refresh the login token first: an expired token makes Supabase reject
        // the upload ("exp" claim timestamp check failed), often after a long wait.
        await supabase.auth.refreshSession().catch(() => null);

        const uploadOnce = () =>
          supabase.storage.from("workflow-media").upload(filePath, selectedFile, {
            cacheControl: "3600",
            upsert: false,
          });

        let { error: storageError } = await uploadOnce();

        if (storageError && /exp|jwt|token/i.test(storageError.message || "")) {
          await supabase.auth.refreshSession().catch(() => null);
          ({ error: storageError } = await uploadOnce());
        }

        if (storageError) {
          throw new Error(
            `Failed to upload ${selectedFile.name}: ${storageError.message}`
          );
        }

        const {
          data: { publicUrl },
        } = supabase.storage.from("workflow-media").getPublicUrl(filePath);

        finalUrl = publicUrl;
      }

      updateWorkflow({
        source: "user_uploaded",
        name: (workflow.name || "").trim(),
        uploadFiles: [finalUrl] as any,
      });

      router.push("/workflows/create/schedule");
    } catch (err: any) {
      console.error("Direct upload error:", err);
      setUploadError(err.message || "Failed to upload file to storage.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-6 py-12 md:px-10">
        {/* HEADER */}
        <div className="mb-10">
          <p className="text-sm font-medium" style={{ color: "#a78bfa" }}>
            ✦ Workflow Builder
          </p>

          <h1 className="mt-2 text-4xl font-bold">
            Upload Your Content — We Post It For You
          </h1>
          <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
            Name your workflow, upload a single video or image, and Postoll
            schedules and posts it for you automatically.
          </p>
        </div>

        {/* MAIN CARD */}
        <div
          className="space-y-8 rounded-2xl border p-8"
          style={{
            background: "var(--card)",
            borderColor: "var(--border)",
          }}
        >
          {/* WORKFLOW NAME */}
          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">Workflow Name</label>
              <span className="text-xs" style={{ color: "#8b5cf6" }}>
                Required
              </span>
            </div>

            <input
              value={workflow.name || ""}
              onChange={(e) => updateWorkflow({ name: e.target.value })}
              placeholder="Example: Weekly Product Reels"
              className="mt-3 w-full rounded-xl border p-4 outline-none transition focus:border-purple-500"
              style={{
                background: "var(--background)",
                borderColor: (workflow.name || "").trim()
                  ? "#8b5cf6"
                  : "var(--border)",
              }}
            />
          </div>

          {/* UPLOAD */}
          <div>
            <h2 className="text-xl font-semibold">Upload Content</h2>

            <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
              Upload one video or image file for this workflow. Selecting another
              file replaces the current one.
            </p>

            <label
              className="mt-5 flex min-h-52 cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed transition hover:border-purple-500"
              style={{
                borderColor: selectedFile ? "#8b5cf6" : "var(--border)",
                background: selectedFile
                  ? "rgba(139,92,246,.08)"
                  : "var(--background)",
              }}
            >
              <div className="text-4xl">📤</div>

              <p className="mt-3 text-sm font-medium">
                {selectedFile
                  ? "Click to replace selected file"
                  : "Click to upload a single file"}
              </p>

              <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                MP4, MOV, JPG, PNG — 1 file per workflow, up to 50 MB
              </p>

              <input
                type="file"
                accept="video/*,image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  handleSingleFile(file);
                  e.target.value = "";
                }}
              />
            </label>

            {/* SELECTED FILE */}
            {selectedFile && (
              <div
                className="mt-4 rounded-xl border p-4"
                style={{
                  borderColor: "var(--border)",
                }}
              >
                <p className="font-medium">Selected File (1 of 1)</p>

                <div className="mt-3">
                  <div
                    className="flex items-center justify-between rounded-lg px-3 py-2 text-sm"
                    style={{
                      background: "var(--background)",
                    }}
                  >
                    <span className="truncate pr-3">
                      {typeof selectedFile === "string"
                        ? selectedFile
                        : selectedFile.name}
                    </span>

                    <div className="flex shrink-0 items-center gap-3">
                      {typeof selectedFile !== "string" && (
                        <span
                          className="text-xs"
                          style={{
                            color: "var(--muted)",
                          }}
                        >
                          {(selectedFile.size / 1024 / 1024).toFixed(2)} MB
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={removeFile}
                        className="text-xs text-red-400 hover:text-red-300"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* AUTO CAPTION TOGGLE */}
          <div
            className="flex items-start justify-between gap-4 rounded-xl border p-4"
            style={{ borderColor: autoCaption ? "#8b5cf6" : "var(--border)" }}
          >
            <div>
              <p className="text-sm font-semibold">Write a fresh caption for every post</p>
              <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                On: Postoll writes a new short caption and 5 hashtags each time this workflow posts, based on
                your content idea. Off: the caption you write is reused every time.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoCaption}
              aria-label="Write a fresh caption for every post"
              onClick={() => updateWorkflow({ autoCaption: !autoCaption })}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${autoCaption ? "bg-[#7C5CFF]" : "bg-zinc-700"}`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${autoCaption ? "left-[22px]" : "left-0.5"}`}
              />
            </button>
          </div>

          {/* DESCRIPTION & CAPTION */}
          {autoCaption ? (
            <div>
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium">What is this content about?</label>
                <span className="text-xs" style={{ color: ideaReady ? "#8b5cf6" : "var(--muted)" }}>
                  Required
                </span>
              </div>
              <textarea
                value={contentIdea}
                readOnly={Boolean(workflow.captionGenerated)}
                onChange={(e) => updateWorkflow({ contentIdea: e.target.value })}
                placeholder="Example: Our handmade cookie shop. This video shows fresh chocolate chip cookies coming out of the oven."
                className="mt-3 min-h-28 w-full rounded-xl border p-4 outline-none transition focus:border-purple-500"
                style={{
                  background: "var(--background)",
                  borderColor: ideaReady ? "#8b5cf6" : "var(--border)",
                }}
              />
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {!workflow.captionGenerated ? (
                  <button
                    type="button"
                    disabled={aiLoading || !ideaReady}
                    onClick={previewFirstCaption}
                    className="rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-40"
                    style={{ background: "#8b5cf6", color: "#fff" }}
                  >
                    {aiLoading ? "Generating…" : "✨ Generate first caption (1 credit)"}
                  </button>
                ) : (
                  <span className="text-xs" style={{ color: "var(--muted)" }}>
                    Caption generated. Each workflow gets one AI caption &mdash; you can still edit the text
                    below by hand.
                  </span>
                )}
                {aiError && <span className="text-xs text-red-400">{aiError}</span>}
              </div>

              {workflow.uploadDescription.trim().length > 0 ? (
                <div className="mt-5">
                  <label className="text-sm font-medium">First post caption</label>
                  <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                    This goes out with your first post. You can edit it by hand. Every later post gets a new
                    caption written automatically.
                  </p>
                  <textarea
                    value={workflow.uploadDescription}
                    onChange={(e) => updateWorkflow({ uploadDescription: e.target.value })}
                    className="mt-3 min-h-28 w-full rounded-xl border p-4 outline-none transition focus:border-purple-500"
                    style={{ background: "var(--background)", borderColor: "#8b5cf6" }}
                  />
                </div>
              ) : (
                <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
                  Generate the first caption to continue &mdash; it is the one your first post will use. You get
                  one AI caption per workflow.
                </p>
              )}
            </div>
          ) : (
          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">
                Tell Postoll about this content
              </label>

              <span
                className="text-xs"
                style={{
                  color:
                    workflow.uploadDescription.trim().length > 0
                      ? "#8b5cf6"
                      : "var(--muted)",
                }}
              >
                Required
              </span>
            </div>

            <textarea
              value={workflow.uploadDescription}
              onChange={(e) =>
                updateWorkflow({
                  uploadDescription: e.target.value,
                })
              }
              placeholder="Example: This is a new product launch video for our luxury watch collection. The video shows the watch, its design and premium features."
              className="mt-3 min-h-36 w-full rounded-xl border p-4 outline-none transition focus:border-purple-500"
              style={{
                background: "var(--background)",
                borderColor:
                  workflow.uploadDescription.trim().length > 0
                    ? "#8b5cf6"
                    : "var(--border)",
              }}
            />

            <div className="mt-3 flex flex-wrap items-center gap-3">
              {workflow.captionGenerated ? (
                <span className="text-xs" style={{ color: "var(--muted)" }}>
                  Caption generated. Each workflow gets one AI caption &mdash; you can still edit the text
                  above by hand.
                </span>
              ) : (
              <button
                type="button"
                disabled={aiLoading || workflow.uploadDescription.trim().length < 10}
                onClick={async () => {
                  setAiError("");
                  setAiLoading(true);
                  try {
                    const res = await fetch("/api/ai/caption", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        description: workflow.uploadDescription,
                        contentType: "post",
                      }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      throw new Error(data.error || "Generate failed");
                    }
                    const tags = cleanHashtags(data.hashtags)
                      .map((t) => `#${t}`)
                      .join(" ");
                    updateWorkflow({
                      uploadDescription: [data.caption, tags]
                        .filter(Boolean)
                        .join("\n\n"),
                      captionGenerated: true,
                    });
                  } catch (e) {
                    setAiError(
                      e instanceof Error ? e.message : "Generate failed"
                    );
                  } finally {
                    setAiLoading(false);
                  }
                }}
                className="rounded-xl px-4 py-2 text-sm font-medium disabled:opacity-40"
                style={{
                  background: "#8b5cf6",
                  color: "#fff",
                }}
              >
                {aiLoading ? "Generating…" : "✨ Generate caption & hashtags (1 credit)"}
              </button>
              )}
              {aiError && (
                <span className="text-xs text-red-400">{aiError}</span>
              )}
            </div>
          </div>
          )}

          {/* PERMANENT FIRST LINE */}
          <div
            className="rounded-xl border p-4"
            style={{ borderColor: workflow.fixedLineEnabled ? "#8b5cf6" : "var(--border)" }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Add a permanent first line to every post</p>
                <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                  Goes at the very start of every post&apos;s description, before the caption. For example:
                  Follow @youraccount. Works with your own caption or the AI one.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(workflow.fixedLineEnabled)}
                aria-label="Add a permanent first line to every post"
                onClick={() => updateWorkflow({ fixedLineEnabled: !workflow.fixedLineEnabled })}
                className={`relative h-6 w-11 shrink-0 rounded-full transition ${workflow.fixedLineEnabled ? "bg-[#7C5CFF]" : "bg-zinc-700"}`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${workflow.fixedLineEnabled ? "left-[22px]" : "left-0.5"}`}
                />
              </button>
            </div>
            {workflow.fixedLineEnabled && (
              <textarea
                value={workflow.fixedLine ?? ""}
                maxLength={300}
                onChange={(e) => updateWorkflow({ fixedLine: e.target.value })}
                placeholder="Example: Follow @youraccount"
                className="mt-3 min-h-16 w-full rounded-xl border p-3 text-sm outline-none transition focus:border-purple-500"
                style={{
                  background: "var(--background)",
                  borderColor: (workflow.fixedLine ?? "").trim() ? "#8b5cf6" : "var(--border)",
                }}
              />
            )}
          </div>

          {uploading && (
            <div className="rounded-xl border p-4 text-sm" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
              Uploading your file. Large videos can take a minute or two on slower connections. Please keep this page open.
            </div>
          )}

          {uploadError && (
            <div className="rounded-xl border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
              {uploadError}
            </div>
          )}

          {/* BUTTONS */}
          <div
            className="flex justify-between border-t pt-6"
            style={{
              borderColor: "var(--border)",
            }}
          >
            <button
              type="button"
              onClick={() => router.push("/workflows")}
              className="rounded-xl border px-6 py-3 text-sm font-medium"
              style={{
                borderColor: "var(--border)",
              }}
            >
              ← Back to Workflows
            </button>

            <button
              type="button"
              disabled={!canContinue || uploading}
              onClick={continueNext}
              className="rounded-xl px-6 py-3 text-sm font-semibold disabled:opacity-40"
              style={{
                background: "#8b5cf6",
                color: "#fff",
              }}
            >
              {uploading
                ? `Uploading… ${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")}`
                : "Continue to Schedule →"}
            </button>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
