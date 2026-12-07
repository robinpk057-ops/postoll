"use client";

import { parseCaptionFromDescription } from "@/lib/content/captionFromDescription";
import { composeCaption } from "@/lib/content/autoCaption";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AppShell from "../../../AppShell";
import { useWorkflow } from "../context";
import { createClient } from "@/lib/supabase/client";
import { computePreview } from "@/lib/workflows/schedulePreview";

type DatabaseSource = "ai_generated" | "user_uploaded";

/*
|--------------------------------------------------------------------------
| MIME -> EXTENSION MAP (client-side)
|--------------------------------------------------------------------------
*/

const MIME_EXTENSION_MAP: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

function getClientExtension(file: any): string {
  if (typeof file === "string") {
    const parts = file.split("?")[0].split(".");
    return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "mp4";
  }

  const mapped = MIME_EXTENSION_MAP[file.type];
  if (mapped) {
    return mapped;
  }

  const parts = file.name.split(".");
  if (parts.length > 1) {
    return parts[parts.length - 1].toLowerCase();
  }

  return "bin";
}

function getClientContentCategory(file: any): "post" | "reel" {
  if (typeof file === "string") {
    // If it's a video file URL extension or default to reel for videos
    if (file.match(/\.(mp4|mov|webm|avi)$/i)) {
      return "reel";
    }
    return "post";
  }

  if (file.type && file.type.startsWith("video/")) {
    return "reel";
  }

  return "post";
}

export default function ReviewPage() {
  const router = useRouter();
  const supabase = createClient();

  const { workflow } = useWorkflow();

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Live status of the accounts picked on the previous step, so Review can warn
  // about any that will not post (login expired, disconnected, removed).
  const [accountStatus, setAccountStatus] = useState<Record<string, boolean> | null>(null);
  const [statusReload, setStatusReload] = useState(0);

  useEffect(() => {
    const ids = (workflow?.selectedAccounts ?? []).map((a) => a.accountId);
    if (ids.length === 0) {
      setAccountStatus({});
      return;
    }
    let active = true;
    (async () => {
      const { data, error: statusError } = await supabase
        .from("accounts")
        .select("id, connected")
        .in("id", ids);
      if (!active) return;
      if (statusError) {
        // If we cannot check, do not warn and do not block.
        setAccountStatus(null);
        return;
      }
      const map: Record<string, boolean> = {};
      for (const row of data ?? []) map[row.id] = row.connected !== false;
      setAccountStatus(map);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflow?.selectedAccounts, statusReload]);

  /*
  |--------------------------------------------------------------------------
  | NORMALIZE SOURCE
  |--------------------------------------------------------------------------
  |
  | Database allows only:
  |
  | ai_generated
  | user_uploaded
  |
  */

  function getDatabaseSource(): DatabaseSource | null {
    const rawSource = String(workflow?.source ?? "")
      .trim()
      .toLowerCase();

    if (
      rawSource === "ai" ||
      rawSource === "ai-generated" ||
      rawSource === "ai_generated" ||
      rawSource === "aigenerated"
    ) {
      return "ai_generated";
    }

    if (
      rawSource === "uploaded" ||
      rawSource === "user-uploaded" ||
      rawSource === "user_uploaded" ||
      rawSource === "useruploaded"
    ) {
      return "user_uploaded";
    }

    /*
     * If files were uploaded, this is definitely
     * user-uploaded content.
     */
    if (
      workflow?.uploadFiles &&
      workflow.uploadFiles.length > 0
    ) {
      return "user_uploaded";
    }

    /*
     * If the workflow contains AI content information,
     * treat it as AI-generated.
     */
    if (
      workflow?.contentDescription ||
      workflow?.reelScript ||
      workflow?.postScript
    ) {
      return "ai_generated";
    }

    return null;
  }

  /*
  |--------------------------------------------------------------------------
  | CONTENT TYPE
  |--------------------------------------------------------------------------
  */

  function getContentType(): string {
    const formats = workflow?.formats ?? [];

    if (formats.length === 0) {
      return "reel";
    }

    const normalized = formats.map((item: string) =>
      String(item).trim().toLowerCase()
    );

    const hasReel =
      normalized.includes("reel") ||
      normalized.includes("reels") ||
      normalized.includes("video");

    const hasPost =
      normalized.includes("post") ||
      normalized.includes("posts") ||
      normalized.includes("image");

    if (hasReel && hasPost) {
      return "both";
    }

    if (hasReel) {
      return "reel";
    }

    if (hasPost) {
      return "post";
    }

    return normalized[0] || "reel";
  }

  /*
  |--------------------------------------------------------------------------
  | POSTS PER DAY
  |--------------------------------------------------------------------------
  |
  | Database currently has only:
  |
  | posts_per_day
  |
  | It does NOT have:
  |
  | reels_per_day
  |
  */

  function getPostsPerDay(): number {
    const reelsPerDay = Number(
      workflow?.reelsPerDay ?? 0
    );

    const postsPerDay = Number(
      workflow?.postsPerDay ?? 0
    );

    const contentType = getContentType();

    if (contentType === "reel") {
      return Number.isFinite(reelsPerDay)
        ? reelsPerDay
        : 0;
    }

    if (contentType === "post") {
      return Number.isFinite(postsPerDay)
        ? postsPerDay
        : 0;
    }

    if (contentType === "both") {
      return (
        (Number.isFinite(reelsPerDay)
          ? reelsPerDay
          : 0) +
        (Number.isFinite(postsPerDay)
          ? postsPerDay
          : 0)
      );
    }

    return Number.isFinite(postsPerDay)
      ? postsPerDay
      : 0;
  }

  /*
  |--------------------------------------------------------------------------
  | DURATION
  |--------------------------------------------------------------------------
  */

  function getDurationType(): string {
    return workflow?.scheduleDuration || "unlimited";
  }

  /*
  |--------------------------------------------------------------------------
  | START DATE
  |--------------------------------------------------------------------------
  */

  function getStartDate(): string {
    const custom = (workflow as { customStartDate?: string }).customStartDate;
    if (custom) {
      return custom;
    }
    return new Date().toISOString().slice(0, 10);
  }

  /*
  |--------------------------------------------------------------------------
  | END DATE
  |--------------------------------------------------------------------------
  */

  function getEndDate(): string | null {
    const durationType = getDurationType();
    const customEnd = (workflow as { customEndDate?: string }).customEndDate;

    if (durationType === "unlimited") {
      return null;
    }

    if (durationType === "custom") {
      return customEnd ?? null;
    }

    if (customEnd) {
      return customEnd;
    }

    const monthsMap: Record<string, number> = {
      "1_month": 1,
      "3_months": 3,
      "6_months": 6,
      "12_months": 12,
    };

    const months = monthsMap[durationType] ?? 1;
    const end = new Date();
    end.setMonth(end.getMonth() + months);
    return end.toISOString().slice(0, 10);
  }


  function computeEndDate(
    durationType: string,
    start: Date,
    customEnd?: string | null
  ): string | null {
    if (durationType === "unlimited") return null;
    if (durationType === "custom") {
      return customEnd || null;
    }

    const months: Record<string, number> = {
      "1_month": 1,
      "3_months": 3,
      "6_months": 6,
      "12_months": 12,
    };
    const m = months[durationType] ?? 1;
    const end = new Date(start);
    end.setMonth(end.getMonth() + m);
    return end.toISOString().slice(0, 10);
  }

  /*
  |--------------------------------------------------------------------------
  | ACTIVATE WORKFLOW
  |--------------------------------------------------------------------------
  */


  async function activateWorkflow() {
    try {
      setLoading(true);
      setError("");
      setMessage("");

      console.log("1. Starting activateWorkflow");
      console.log("selectedAccounts:", workflow.selectedAccounts);
      console.log("platforms:", workflow.platforms);

      if (!workflow) {
        throw new Error("Workflow data is missing. Please go back and complete the workflow.");
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("Please login first.");

      const databaseSource = getDatabaseSource();
      if (!databaseSource) {
        throw new Error("Please select how Postoll should create or receive your content.");
      }

      if (
        !workflow.selectedAccounts ||
        workflow.selectedAccounts.length === 0
      ) {
        throw new Error("Please select at least one social account on the Accounts step.");
      }

      if (
        accountStatus &&
        workflow.selectedAccounts.every((a) => accountStatus[a.accountId] !== true)
      ) {
        throw new Error(
          "None of the selected accounts can post right now. Reconnect at least one on the Accounts page, then try again."
        );
      }

      const contentType = getContentType();
      const postsPerDay = getPostsPerDay();
      const durationType = getDurationType();
      const startDate = getStartDate();
      const endDate = getEndDate();
      const platforms = workflow.platforms ?? [];
      const approvalRequired = Boolean(workflow.requireApproval);
      const approvalBefore = workflow.requireApproval
        ? workflow.approvalTime || null
        : null;

      const scheduleDays = workflow.scheduleDays ?? [];
      const scheduleSlots = workflow.scheduleSlots ?? [];

      if (scheduleDays.length === 0) {
        throw new Error("Please select at least one posting day.");
      }
      if (scheduleSlots.length === 0) {
        throw new Error("Please add at least one posting time.");
      }

      console.log("2. After validations, about to create workflow");

      // 1. Create workflow
      const {
        data: workflowData,
        error: workflowError,
      } = await supabase
        .from("workflows")
        .insert({
          user_id: user.id,
          name: workflow.name || "Untitled Workflow",
          source: databaseSource,
          mode: databaseSource === "ai_generated" ? "ai_generated" : "user_uploaded",
          status: "active",
          active: true,
          description:
            workflow.contentDescription ||
            workflow.uploadDescription ||
            null,
          // Only sent when switched on, so workflows without it are unaffected.
          ...(workflow.autoCaption && databaseSource === "user_uploaded"
            ? {
                auto_caption: true,
                content_idea: (workflow.contentIdea ?? "").trim() || null,
              }
            : {}),
          ...(workflow.autoCaption &&
          workflow.fixedLineEnabled &&
          (workflow.fixedLine ?? "").trim() &&
          databaseSource === "user_uploaded"
            ? { fixed_caption_line: workflow.fixedLine.trim() }
            : {}),
        })
        .select()
        .single();

      if (workflowError) throw workflowError;
      if (!workflowData?.id) {
        throw new Error("Workflow was created but no workflow ID was returned.");
      }

      const workflowId = workflowData.id;
      console.log("3. Workflow created, id:", workflowId);

      // 2. Create workflow_settings
      const { error: settingsError } = await supabase
        .from("workflow_settings")
        .insert({
          workflow_id: workflowId,
          content_type: contentType,
          platforms: platforms,
          posts_per_day: postsPerDay,
          duration_type: durationType,
          start_date: startDate,
          end_date: endDate,
          approval_required: approvalRequired,
          approval_before: approvalBefore,
          timezone: workflow.timezone || null,
        });

      if (settingsError) {
        await supabase.from("workflows").delete().eq("id", workflowId);
        throw settingsError;
      }
      console.log("4. Settings created");

      // 3. Create workflow_accounts (Inserted ONCE here)
      if (workflow.selectedAccounts.length > 0) {
        const accountRows = workflow.selectedAccounts.map((acc) => ({
          workflow_id: workflowId,
          platform: (acc.platform || "").toLowerCase(),
          account_id: acc.accountId,
        }));

        const { error: accountsError } = await supabase
          .from("workflow_accounts")
          .insert(accountRows);

        if (accountsError) {
          await supabase.from("workflow_settings").delete().eq("workflow_id", workflowId);
          await supabase.from("workflows").delete().eq("id", workflowId);
          throw accountsError;
        }
      }
      console.log("5. workflow_accounts created");

      // 4. Register user content directly in Supabase (bypassing serverless timeouts)
      let uploadedContentIds: string[] = [];

      if (
        databaseSource === "user_uploaded" &&
        workflow.uploadFiles &&
        workflow.uploadFiles.length > 0
      ) {
        try {
          const parsedCaption = parseCaptionFromDescription(workflow.uploadDescription);
          for (const fileUrl of workflow.uploadFiles) {
            const fileType = typeof fileUrl === "string" && (fileUrl as string).match(/\.(mp4|mov|webm|avi)$/i) ? "reel" : "post";
            const { data: contentData, error: contentError } = await supabase
              .from("content")
              .insert({
                workflow_id: workflowId,
                user_id: user.id,
                file_url: typeof fileUrl === "string" ? fileUrl : "",
                image_url: typeof fileUrl === "string" ? fileUrl : "", // <-- Add this line!
                type: fileType,
                title: parsedCaption.title,
                caption: composeCaption(
                  workflow.autoCaption && workflow.fixedLineEnabled ? workflow.fixedLine : "",
                  parsedCaption.caption
                ) || parsedCaption.caption,
                hashtags: parsedCaption.hashtags,
              })
              .select()
              .single();

            if (contentError) {
              throw new Error("Failed to register content: " + contentError.message);
            }

            if (contentData?.id) {
              uploadedContentIds.push(contentData.id);
            }
          }
        } catch (uploadLoopError) {
          // Rollback if anything fails
          if (uploadedContentIds.length > 0) {
            await supabase.from("content").delete().in("id", uploadedContentIds);
          }

          await supabase.from("workflow_accounts").delete().eq("workflow_id", workflowId);
          await supabase.from("workflow_settings").delete().eq("workflow_id", workflowId);
          await supabase.from("workflows").delete().eq("id", workflowId);

          throw uploadLoopError;
        }
      }
      console.log("6. Content registration finished");

      // 5. Create schedule slotsgit push origin main
      const dayToNumber: Record<string, number> = {
        sunday: 0, sun: 0,
        monday: 1, mon: 1,
        tuesday: 2, tue: 2, tues: 2,
        wednesday: 3, wed: 3,
        thursday: 4, thu: 4, thurs: 4,
        friday: 5, fri: 5,
        saturday: 6, sat: 6,
      };

      const scheduleRows: Array<{
        workflow_id: string;
        user_id: string;
        day_of_week: number;
        slot_number: number;
        post_time: string;
        content_type: string;
        enabled: boolean;
        updated_at: string;
      }> = [];

      for (const day of scheduleDays) {
        let dayOfWeek: number;

        if (typeof day === "string" && /^\d+$/.test(day.trim())) {
          dayOfWeek = Number(day);
        } else {
          const normalizedDay = String(day).trim().toLowerCase();
          const mappedDay = dayToNumber[normalizedDay];
          if (mappedDay === undefined) {
            throw new Error(`Invalid posting day: ${day}`);
          }
          dayOfWeek = mappedDay;
        }

        if (dayOfWeek < 0 || dayOfWeek > 6) {
          throw new Error(`Invalid day-of-week value: ${dayOfWeek}`);
        }

        for (const slot of scheduleSlots) {
          if (!slot.time) {
            throw new Error(`Schedule slot ${slot.number} is missing a time.`);
          }

          scheduleRows.push({
            workflow_id: workflowId,
            user_id: user.id,
            day_of_week: dayOfWeek,
            slot_number: Number(slot.number),
            post_time: slot.time,
            content_type: slot.type,
            enabled: true,
            updated_at: new Date().toISOString(),
          });
        }
      }

      const { error: scheduleError } = await supabase
        .from("workflow_schedule_slots")
        .insert(scheduleRows);

      if (scheduleError) {
        if (uploadedContentIds.length > 0) {
          await fetch("/api/workflows/register-content", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ contentIds: uploadedContentIds }),
          }).catch(() => { });
        }

        await supabase.from("workflow_accounts").delete().eq("workflow_id", workflowId);
        await supabase.from("workflow_schedule_slots").delete().eq("workflow_id", workflowId);
        await supabase.from("workflow_settings").delete().eq("workflow_id", workflowId);
        await supabase.from("workflows").delete().eq("id", workflowId);

        throw scheduleError;
      }

      console.log("7. Schedule slots created – success!");

      setMessage("Workflow activated successfully 🚀");

      setTimeout(() => {
        router.push("/workflows");
      }, 1200);
    } catch (err: unknown) {
      console.error("ACTIVATE ERROR:", err);

      if (err && typeof err === "object" && "message" in err) {
        setError(String((err as { message: unknown }).message));
      } else {
        setError("Unable to activate workflow.");
      }
    } finally {
      setLoading(false);
    }
  }

  /*
  |--------------------------------------------------------------------------
  | DISPLAY VALUES
  |--------------------------------------------------------------------------
  */

  const databaseSource =
    getDatabaseSource();

  const sourceLabel =
    databaseSource === "ai_generated"
      ? "Postoll Creates Content"
      : databaseSource === "user_uploaded"
        ? "User Uploaded Content"
        : "Not selected";

  const contentType =
    getContentType();

  const postsPerDay =
    getPostsPerDay();

  const preview = computePreview({
    days: workflow?.scheduleDays ?? [],
    times:
      workflow?.scheduleSlots?.length
        ? workflow.scheduleSlots.map((slot) => slot.time)
        : (workflow?.scheduleTimes ?? []),
    timezone: workflow?.timezone || "UTC",
    duration: workflow?.scheduleDuration || "unlimited",
    customStart: workflow?.customStartDate || null,
    customEnd: workflow?.customEndDate || null,
  });

  const accountRows = (workflow?.selectedAccounts ?? []).map((acc) => ({
    ...acc,
    ok: accountStatus === null ? true : accountStatus[acc.accountId] === true,
  }));
  const blockedAccounts = accountRows.filter((acc) => !acc.ok);
  const noUsableAccounts = accountRows.length > 0 && blockedAccounts.length === accountRows.length;

  /*
  |--------------------------------------------------------------------------
  | PAGE
  |--------------------------------------------------------------------------
  */

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10 md:px-10 md:py-12">

        {/* HEADER */}

        <div className="mb-8 md:mb-10">
          <p
            className="text-sm font-medium"
            style={{
              color: "#a78bfa",
            }}
          >
            ✦ Workflow Builder
          </p>

          <h1 className="mt-2 text-3xl font-bold sm:text-4xl">
            Review Workflow
          </h1>

          <p
            className="mt-3 text-sm leading-6"
            style={{
              color: "var(--muted)",
            }}
          >
            Check everything before
            activating your Postoll
            workflow.
          </p>
        </div>

        {databaseSource === "user_uploaded" ? (
          <>
            {(preview.skipsToday || blockedAccounts.length > 0) && (
              <div className="mb-5 space-y-3">
                {preview.skipsToday && (
                  <div
                    role="note"
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
                  >
                    Today&apos;s posting time has already passed, so the first post will go out on{" "}
                    <strong>{preview.first?.label ?? "your next posting day"}</strong>.
                  </div>
                )}

                {blockedAccounts.length > 0 && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
                  >
                    <p className="font-semibold">
                      {noUsableAccounts
                        ? "None of your selected accounts can post right now."
                        : `${blockedAccounts.length} of ${accountRows.length} selected accounts won't post until reconnected.`}
                    </p>
                    <ul className="mt-1.5 list-disc pl-5 text-xs text-amber-100/90">
                      {blockedAccounts.map((acc) => (
                        <li key={acc.accountId}>
                          {acc.accountName} ({platformName(acc.platform)})
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-xs text-amber-100/80">
                      {noUsableAccounts
                        ? "Reconnect at least one account to activate this workflow."
                        : "You can still activate now \u2014 the other accounts will post, and these start posting again as soon as you reconnect them."}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <a
                        href="/accounts"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-400/10"
                      >
                        Open Accounts in a new tab &rarr;
                      </a>
                      <button
                        type="button"
                        onClick={() => setStatusReload((n) => n + 1)}
                        className="rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-400/10"
                      >
                        I&apos;ve reconnected &mdash; check again
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <ReviewCard title="Upload Workflow Summary">
              <ReviewRow
                label="Workflow Name"
                value={workflow?.name?.trim() || "Not provided"}
              />

              <ReviewRow
                label="Caption & hashtags"
                value={workflow?.uploadDescription?.trim() || "Not provided"}
              />

              {workflow?.autoCaption && workflow?.fixedLineEnabled && (workflow.fixedLine ?? "").trim() && (
                <ReviewRow
                  label="First line of every post"
                  value={workflow.fixedLine.trim()}
                />
              )}

              <ReviewRow
                label="Captions for later posts"
                value={
                  workflow?.autoCaption
                    ? "A fresh caption and 5 hashtags are written for every post"
                    : "Your caption is reused for every post"
                }
              />

              <ReviewRow
                label="Content file"
                value={
                  workflow?.uploadFiles?.length
                    ? workflow.uploadFiles
                        .map((file: any) => {
                          if (typeof file === "string") {
                            const clean = file.split("?")[0];
                            const parts = clean.split("/");
                            return friendlyFileName(
                              decodeURIComponent(parts[parts.length - 1] || "Uploaded file")
                            );
                          }
                          return file.name;
                        })
                        .join(", ")
                    : "Not provided"
                }
              />

              <ReviewRow
                label="Posting days"
                value={preview.daysLabel || "Not selected"}
              />

              <ReviewRow
                label="Posting times"
                value={
                  preview.timesLabel
                    ? `${preview.timesLabel} (${workflow?.timezone || "UTC"})`
                    : "Not selected"
                }
              />

              <ReviewRow label="Runs for" value={preview.durationLabel} />

              <ReviewRow
                label="First post"
                value={preview.first?.label ?? "No upcoming post \u2014 check your days and times"}
              />

              <ReviewRow
                label="Last post"
                value={
                  preview.totalPosts === null
                    ? "Runs until you stop it"
                    : preview.last?.label ?? "\u2014"
                }
              />

              {preview.totalPosts !== null && (
                <ReviewRow
                  label="Total posts"
                  value={`${preview.totalPosts} ${preview.totalPosts === 1 ? "post" : "posts"} per account`}
                />
              )}

              <ReviewRow
                label="Posts to"
                value={
                  accountRows.length
                    ? accountRows
                        .map(
                          (acc) =>
                            `${acc.accountName} (${platformName(acc.platform)})${acc.ok ? "" : " \u2014 needs reconnecting"}`
                        )
                        .join(", ")
                    : workflow?.platforms?.length
                      ? workflow.platforms.map(platformName).join(", ")
                      : "Not selected"
                }
              />
            </ReviewCard>
          </>
        ) : (
          <>
        {/* WORKFLOW */}

        <ReviewCard title="Workflow">
          <ReviewRow
            label="Source"
            value={sourceLabel}
          />

          <ReviewRow
            label="Content"
            value={
              workflow?.contentDescription ||
              workflow?.uploadDescription ||
              "Not provided"
            }
          />

          <ReviewRow
            label="Content Type"
            value={contentType}
          />
        </ReviewCard>

        {/* SCRIPTS */}

        <ReviewCard title="Content Scripts">
          <ReviewRow
            label="Reel Script"
            value={
              workflow?.reelScript
                ? "Ready"
                : "Will be generated by Postoll"
            }
          />

          <ReviewRow
            label="Post Script"
            value={
              workflow?.postScript
                ? "Ready"
                : "Will be generated by Postoll"
            }
          />

          <div
            className="mt-4 rounded-xl border p-4"
            style={{
              borderColor:
                "var(--border)",
              background:
                "var(--background)",
            }}
          >
            <p className="text-sm font-medium">
              Content strategy
            </p>

            <p
              className="mt-2 text-xs leading-5"
              style={{
                color: "var(--muted)",
              }}
            >
              Postoll will generate the
              detailed post or reel script
              internally when the workflow
              runs. The complete internal
              generation instructions do not
              need to be shown here.
            </p>
          </div>
        </ReviewCard>

        {/* BRANDING */}

        <ReviewCard title="Brand Visibility">
          <ReviewRow
            label="Logo"
            value={
              workflow?.showLogo
                ? workflow?.logoFile
                  ? `Enabled — ${workflow.logoFile.name}`
                  : "Enabled"
                : "Disabled"
            }
          />

          <ReviewRow
            label="Brand/Page Name"
            value={
              workflow?.showPageName
                ? workflow?.brandName ||
                "Enabled"
                : "Disabled"
            }
          />
        </ReviewCard>

        {/* VIDEO */}

        <ReviewCard title="Video Options">
          <ReviewRow
            label="Voice Over"
            value={
              workflow?.voiceOver
                ? workflow?.voiceStyle
                  ? `Enabled — ${workflow.voiceStyle}`
                  : "Enabled"
                : "Disabled"
            }
          />

          <ReviewRow
            label="AI Character"
            value={
              workflow?.characterEnabled
                ? [
                  workflow?.characterGender,
                  workflow?.characterAge,
                ]
                  .filter(Boolean)
                  .join(" • ") ||
                "Enabled"
                : "Disabled"
            }
          />

          <ReviewRow
            label="Target Countries"
            value={
              workflow?.targetCountries?.length
                ? workflow.targetCountries.join(
                  ", "
                )
                : "Not selected"
            }
          />

          <ReviewRow
            label="Background Music"
            value={
              workflow?.backgroundMusic
                ? "Enabled"
                : "Disabled"
            }
          />

          <ReviewRow
            label="Language"
            value={
              workflow?.videoLanguage ||
              workflow?.language ||
              "English"
            }
          />

          <div
            className="mt-4 rounded-xl border p-4"
            style={{
              borderColor:
                "var(--border)",
              background:
                "var(--background)",
            }}
          >
            <p className="text-sm font-medium">
              Video settings
            </p>

            <p
              className="mt-2 text-xs leading-5"
              style={{
                color: "var(--muted)",
              }}
            >
              These settings are currently
              used by the workflow builder.
              They are not written to
              workflow_settings until their
              corresponding database columns
              are added.
            </p>
          </div>
        </ReviewCard>

        {/* SCHEDULE */}

        <ReviewCard title="Schedule">
          <ReviewRow
            label="Timezone"
            value={
              workflow?.timezone ||
              "Not detected"
            }
          />

          <ReviewRow
            label="Reels per day"
            value={String(
              workflow?.reelsPerDay || 0
            )}
          />

          <ReviewRow
            label="Posts per day"
            value={String(
              workflow?.postsPerDay || 0
            )}
          />

          <ReviewRow
            label="Database posting count"
            value={String(
              postsPerDay
            )}
          />

          <ReviewRow
            label="Posting days"
            value={
              workflow?.scheduleDays?.length
                ? workflow.scheduleDays.join(
                  ", "
                )
                : "Not selected"
            }
          />

          <ReviewRow
            label="Posting times"
            value={
              workflow?.scheduleTimes?.length
                ? workflow.scheduleTimes.join(
                  ", "
                )
                : "Not selected"
            }
          />

          <ReviewRow
            label="Duration"
            value={
              workflow?.scheduleDuration ||
              "unlimited"
            }
          />

          {workflow?.scheduleDuration ===
            "custom" && (
              <>
                <ReviewRow
                  label="Start date"
                  value={
                    workflow?.customStartDate ||
                    "Not selected"
                  }
                />

                <ReviewRow
                  label="End date"
                  value={
                    workflow?.customEndDate ||
                    "Not selected"
                  }
                />
              </>
            )}
        </ReviewCard>

        {/* PLATFORMS & ACCOUNTS */}
        <ReviewCard title="Target Accounts">
          {workflow?.selectedAccounts?.length ? (
            <div className="space-y-2">
              {workflow.selectedAccounts.map((acc) => (
                <ReviewRow
                  key={acc.accountId}
                  label={acc.platform.toUpperCase()}
                  value={acc.accountName}
                />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No accounts selected.</p>
          )}
        </ReviewCard>

        {/* APPROVAL */}

        <ReviewCard title="Approval">
          <ReviewRow
            label="Publishing"
            value={
              workflow?.requireApproval
                ? "Approval required"
                : "Automatic posting"
            }
          />

          {workflow?.requireApproval && (
            <ReviewRow
              label="Notification"
              value={
                workflow?.approvalTime ||
                "Not selected"
              }
            />
          )}
        </ReviewCard>

          </>
        )}

        {/* BUTTONS */}

        <div
          className="mt-8 flex flex-col-reverse gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-between"
          style={{
            borderColor:
              "var(--border)",
          }}
        >
          <button
            type="button"
            onClick={() =>
              router.back()
            }
            disabled={loading}
            className="w-full rounded-xl border px-6 py-3 text-sm font-medium sm:w-auto"
            style={{
              borderColor:
                "var(--border)",
            }}
          >
            ← Back
          </button>

          <button
            type="button"
            disabled={
              loading ||
              !databaseSource ||
              noUsableAccounts
            }
            onClick={
              activateWorkflow
            }
            className="w-full rounded-xl px-6 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            style={{
              background:
                "var(--foreground)",
              color:
                "var(--background)",
            }}
          >
            {loading
              ? "Activating..."
              : "Activate Workflow 🚀"}
          </button>
        </div>
      </div>
    </AppShell>
  );
}

/*
|--------------------------------------------------------------------------
| REVIEW CARD
|--------------------------------------------------------------------------
*/

function ReviewCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="mb-6 rounded-2xl border p-5 sm:p-6"
      style={{
        background:
          "var(--card)",
        borderColor:
          "var(--border)",
      }}
    >
      <h2 className="text-lg font-semibold sm:text-xl">
        {title}
      </h2>

      <div className="mt-5 space-y-4">
        {children}
      </div>
    </div>
  );
}

/*
|--------------------------------------------------------------------------
| REVIEW ROW
|--------------------------------------------------------------------------
*/

const PLATFORM_NAMES: Record<string, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  x: "X",
};

function platformName(platform: string): string {
  const key = String(platform || "").toLowerCase();
  return PLATFORM_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

// Uploaded files are stored as "<timestamp>-<random>.<ext>"; show something calmer.
function friendlyFileName(name: string): string {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (/^\d{10,}-[a-z0-9]+\.[a-z0-9]+$/i.test(name)) {
    return ext === "mp4" || ext === "mov" || ext === "webm" ? `Uploaded video (.${ext})` : `Uploaded image (.${ext})`;
  }
  return name;
}

function ReviewRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div
      className="flex flex-col gap-1.5 border-b pb-3 last:border-b-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
      style={{
        borderColor:
          "var(--border)",
      }}
    >
      <span
        className="shrink-0 text-sm"
        style={{
          color:
            "var(--muted)",
        }}
      >
        {label}
      </span>

      <span className="break-words text-sm font-medium sm:max-w-[65%] sm:text-right">
        {value}
      </span>
    </div>
  );
}

