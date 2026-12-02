"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import Link from "next/link";
import AppShell from "../AppShell";
import { createClient } from "@/lib/supabase/client";
import { validateSafetyText } from "@/lib/safety-guardrail";
import type { AspectRatio, ReferenceAsset, VisualStyle } from "@/app/types/ai-director";

type PlanOption = {
  id: "business" | "cartoon" | "custom";
  label: string;
  style: VisualStyle;
  description: string;
  accentBg: string;
  accentText: string;
};

type UploadedPhotoItem = {
  id: string;
  name: string;
  previewUrl: string;
  file: File;
};

type ConnectedAccount = {
  id: string;
  platform: string;
  account_name: string | null;
  account_id: string | null;
  connected?: boolean;
};

type ClipMicroBeat = {
  timeWindowMs?: string;
  actionAndMovement?: string;
  cameraAngleAndMotion?: string;
  expressionAndBodyLanguage?: string;
  dialogueAndBackgroundVoice?: string;
  backgroundToneAndSfx?: string;
};

type ClipScene = {
  sceneNumber?: number;
  startSec?: number;
  endSec?: number;
  voiceAndDialogueStatus?: "ON" | "OFF" | string;
  characterAndProductSpec?: string;
  environmentAndPropLayout?: string;
  continuationFromPreviousScene?: string;
  microBeats?: ClipMicroBeat[];
  visualPrompt?: string;
  motionOrCameraNote?: string;
  narration?: string;
  narrationOrOverlayText?: string;
  durationSeconds?: number;
};

type StoryboardPreview = {
  hook?: string;
  angleSummary?: string;
  characterAndVisualAnchor?: string;
  environmentAndPropsMaster?: string;
  voiceAndDialogueToggleState?: "ENABLED" | "DISABLED" | string;
  voiceoverScript?: string;
  caption?: string;
  hashtags?: string[];
  scenes?: ClipScene[];
};

type SoundDialogueChoice = "dialogue_and_sound" | "sound_only" | "off";

type GeneratedJobItem = {
  id: string;
  workflow_id: string;
  run_date: string;
  status: string;
  approval_status: string;
  target_account_ids: string[];
  credits_charged: number;
  credits_refunded: boolean;
  storyboard_json: StoryboardPreview | null;
  final_video_url?: string | null;
  created_at: string;
};

const PLAN_OPTIONS: PlanOption[] = [
  {
    id: "business",
    label: "Business",
    style: "brand",
    description:
      "Polished brand messaging, product showcases, and value-driven short videos.",
    accentBg: "rgba(124, 92, 255, 0.16)",
    accentText: "#C4B5FD",
  },
  {
    id: "cartoon",
    label: "Cartoon",
    style: "cartoon",
    description:
      "Illustrated scenes, recurring characters, and engaging animated storytelling.",
    accentBg: "rgba(236, 72, 153, 0.16)",
    accentText: "#F9A8D4",
  },
  {
    id: "custom",
    label: "Custom",
    style: "brand",
    description:
      "Define your own category, creative direction, and automated video rules.",
    accentBg: "rgba(16, 185, 129, 0.16)",
    accentText: "#6EE7B7",
  },
];

const PHOTO_RULE_PRESETS = [
  "Use this same image across all generated videos",
  "Use different product images per video or scene",
  "Keep the primary subject consistent across shots",
  "Cycle through uploaded reference images sequentially",
];

const DAYS = [
  { label: "Sun", value: 0 },
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
];

const inputClass =
  "w-full rounded-xl border border-white/20 bg-[#141414] px-4 py-3 text-sm text-white placeholder:text-neutral-400 focus:border-[#7C5CFF] focus:outline-none";

function clampDuration(value: number): number {
  if (Number.isNaN(value)) return 30;
  return value >= 22 ? 30 : 15;
}

export default function AutomaticPostingPage() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [isSignedIn, setIsSignedIn] = useState<boolean>(false);
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccount[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [recentJobs, setRecentJobs] = useState<GeneratedJobItem[]>([]);
  const [loadingAccountData, setLoadingAccountData] = useState<boolean>(true);
  const [buyCreditsOpen, setBuyCreditsOpen] = useState<boolean>(false);
  const [creditPackAmount, setCreditPackAmount] = useState<number>(10);
  const [buyingCredits, setBuyingCredits] = useState<boolean>(false);

  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editingSceneIndex, setEditingSceneIndex] = useState<number | null>(null);
  const [editVisualPrompt, setEditVisualPrompt] = useState<string>("");
  const [editNarration, setEditNarration] = useState<string>("");
  const [regeneratingClipKey, setRegeneratingClipKey] = useState<string | null>(null);
  const [stitchingJobId, setStitchingJobId] = useState<string | null>(null);
  const [approvingJobId, setApprovingJobId] = useState<string | null>(null);
  const DRAFT_STORAGE_KEY = "postoll:four_section_draft:v1";
  const [draftHydrated, setDraftHydrated] = useState<boolean>(false);
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);
  const [soundDialogueMode, setSoundDialogueMode] =
    useState<SoundDialogueChoice>("dialogue_and_sound");

  const [selectedPlanId, setSelectedPlanId] = useState<"business" | "cartoon" | "custom">("business");
  const [customCategoryName, setCustomCategoryName] = useState<string>("");
  const [seriesName, setSeriesName] = useState<string>("");
  const [audienceAndTone, setAudienceAndTone] = useState<string>("");
  const [coreConcept, setCoreConcept] = useState<string>("");
  const [creativeNotes, setCreativeNotes] = useState<string>("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          selectedPlanId?: "business" | "cartoon" | "custom";
          customCategoryName?: string;
          seriesName?: string;
          audienceAndTone?: string;
          coreConcept?: string;
          creativeNotes?: string;
          soundDialogueMode?: SoundDialogueChoice;
        };
        if (
          parsed.selectedPlanId === "business" ||
          parsed.selectedPlanId === "cartoon" ||
          parsed.selectedPlanId === "custom"
        ) {
          setSelectedPlanId(parsed.selectedPlanId);
        }
        if (typeof parsed.customCategoryName === "string") {
          setCustomCategoryName(parsed.customCategoryName);
        }
        if (typeof parsed.seriesName === "string") {
          setSeriesName(parsed.seriesName);
        }
        if (typeof parsed.audienceAndTone === "string") {
          setAudienceAndTone(parsed.audienceAndTone);
        }
        if (typeof parsed.coreConcept === "string") {
          setCoreConcept(parsed.coreConcept);
        }
        if (typeof parsed.creativeNotes === "string") {
          setCreativeNotes(parsed.creativeNotes);
        }
        if (
          parsed.soundDialogueMode === "dialogue_and_sound" ||
          parsed.soundDialogueMode === "sound_only" ||
          parsed.soundDialogueMode === "off"
        ) {
          setSoundDialogueMode(parsed.soundDialogueMode);
        }
      }
    } catch {
      // Ignore storage read issues
    } finally {
      setDraftHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!draftHydrated) return;
    try {
      window.localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          selectedPlanId,
          customCategoryName,
          seriesName,
          audienceAndTone,
          coreConcept,
          creativeNotes,
          soundDialogueMode,
        })
      );
    } catch {
      // Ignore storage write issues
    }
  }, [
    draftHydrated,
    selectedPlanId,
    customCategoryName,
    seriesName,
    audienceAndTone,
    coreConcept,
    creativeNotes,
    soundDialogueMode,
  ]);

  const [photos, setPhotos] = useState<UploadedPhotoItem[]>([]);
  const [photoUsageRule, setPhotoUsageRule] = useState<string>(
    "Use this same image across all generated videos"
  );

  const [scriptOutline, setScriptOutline] = useState<string>("");
  const [hookAndCta, setHookAndCta] = useState<string>("");
  const [referenceLinksText, setReferenceLinksText] = useState<string>("");

  const [selectedDays, setSelectedDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [postTime, setPostTime] = useState<string>("10:00");
  const [contentFormat, setContentFormat] = useState<"video" | "image">("video");
  const isImageMode = contentFormat === "image";

  const timeSlotOptions = Array.from({ length: 96 }, (_, idx) => {
    const totalMins = idx * 15;
    const h24 = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    const value = `${String(h24).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
    const period = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    const label = `${String(h12).padStart(2, "0")}:${String(mins).padStart(2, "0")} ${period} (${value})`;
    return { value, label };
  });

  const normalizedTimeOptions =
    postTime && !timeSlotOptions.some((o) => o.value === postTime)
      ? [{ value: postTime, label: `${postTime} (Custom)` }, ...timeSlotOptions]
      : timeSlotOptions;
  const [outputLanguage, setOutputLanguage] = useState<string>("en");
  const [selectedReelTone, setSelectedReelTone] = useState<string>("Warm & Friendly");
  const [customReelTone, setCustomReelTone] = useState<string>("");
  const [targetMarket, setTargetMarket] = useState<string>("Global");
  const [userTimezone, setUserTimezone] = useState<string>(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  });
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("9:16");
  const [durationSeconds, setDurationSeconds] = useState<number>(30);
  const [autoPublish, setAutoPublish] = useState<boolean>(true);
  const [runFirstNow, setRunFirstNow] = useState<boolean>(true);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [retryingRun, setRetryingRun] = useState<boolean>(false);
  const [savedWorkflows, setSavedWorkflows] = useState<Array<Record<string, unknown>>>([]);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [expandedPastMonths, setExpandedPastMonths] = useState<Record<string, boolean>>({});
  const [pauseModalJobId, setPauseModalJobId] = useState<string | null>(null);
  const [pauseFeedbackText, setPauseFeedbackText] = useState<string>("");
  const [pausingJobId, setPausingJobId] = useState<string | null>(null);
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [editWorkflowName, setEditWorkflowName] = useState<string>("");
  const [editWorkflowConcept, setEditWorkflowConcept] = useState<string>("");
  const [editWorkflowScript, setEditWorkflowScript] = useState<string>("");
  const [editWorkflowTone, setEditWorkflowTone] = useState<string>("");
  const [savingWorkflowEdit, setSavingWorkflowEdit] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    workflowId: string;
    jobId?: string;
    name: string;
    slotsCount: number;
    runSummary?: string;
    storyboard?: StoryboardPreview;
  } | null>(null);

  const activePlan =
    PLAN_OPTIONS.find((p) => p.id === selectedPlanId) ?? PLAN_OPTIONS[0];

  const pendingApprovalJobs = recentJobs.filter(
    (j) => j.approval_status === "pending_approval" && j.status === "completed"
  );

  async function refreshAccountAndJobs() {
    setLoadingAccountData(true);
    try {
      const supabase = createClient();
      if (!supabase) return;
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setIsSignedIn(false);
        return;
      }
      setIsSignedIn(true);

      const [billingRes, accountsRes, jobsRes] = await Promise.all([
        fetch("/api/billing/me", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/accounts", { cache: "no-store" })
          .then(async (r) => {
            if (!r.ok) return { accounts: [] };
            const json = await r.json();
            return {
              accounts: Array.isArray(json?.accounts)
                ? json.accounts.filter((a: { connected?: boolean }) => a.connected !== false)
                : [],
            };
          })
          .catch(() => ({ accounts: [] })),
        supabase
          .from("generation_jobs")
          .select(
            "id, workflow_id, run_date, status, approval_status, target_account_ids, credits_charged, credits_refunded, storyboard_json, final_video_url, created_at"
          )
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(6),
      ]);

      if (billingRes && typeof (billingRes as { credits?: unknown }).credits === "number") {
        setCreditBalance((billingRes as { credits: number }).credits);
      }

      const accts = Array.isArray((accountsRes as { accounts?: unknown }).accounts)
        ? ((accountsRes as { accounts: ConnectedAccount[] }).accounts)
        : [];
      setConnectedAccounts(accts);
      setSelectedAccountIds((prev) =>
        prev.length > 0 ? prev : accts.map((a) => a.id)
      );

      if (Array.isArray(jobsRes.data)) {
        setRecentJobs(jobsRes.data as GeneratedJobItem[]);
      }
    } finally {
      setLoadingAccountData(false);
    }
  }

  useEffect(() => {
    refreshAccountAndJobs();
  }, []);

  function toggleAccountSelection(accountId: string) {
    setSelectedAccountIds((prev) =>
      prev.includes(accountId)
        ? prev.filter((id) => id !== accountId)
        : [...prev, accountId]
    );
  }

  function handlePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const nextItems: UploadedPhotoItem[] = files.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      name: file.name,
      previewUrl: URL.createObjectURL(file),
      file,
    }));

    setPhotos((prev) => [...prev, ...nextItems]);
    e.target.value = "";
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }

  function toggleDay(dayValue: number) {
    setSelectedDays((prev) =>
      prev.includes(dayValue)
        ? prev.filter((d) => d !== dayValue)
        : [...prev, dayValue].sort((a, b) => a - b)
    );
  }

  function resetBuilder() {
    photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setStep(1);
    setSelectedPlanId("business");
    setCustomCategoryName("");
    setSeriesName("");
    setAudienceAndTone("");
    setCoreConcept("");
    setCreativeNotes("");
    setPhotos([]);
    setPhotoUsageRule(
      contentFormat === "image"
        ? "Use this same image as the visual reference for the post"
        : "Use this same image across all generated videos"
    );
    setScriptOutline("");
    setHookAndCta("");
    setReferenceLinksText("");
    setSelectedDays([1, 2, 3, 4, 5]);
    setPostTime("10:00");
    setAspectRatio("9:16");
    setDurationSeconds(30);
    setAutoPublish(true);
    setRunFirstNow(true);
    setError(null);
    setStatusMessage(null);
    setCreatedResult(null);
  }

    function startEditingClip(jobId: string, sceneIndex: number, scene: ClipScene) {
    setEditingJobId(jobId);
    setEditingSceneIndex(sceneIndex);
    setEditVisualPrompt(scene.visualPrompt || "");
    setEditNarration(scene.narrationOrOverlayText || scene.narration || "");
  }

  async function handleDeleteGeneratedJob(jobId: string) {
    setError(null);
    setDeletingJobId(jobId);
    try {
      const res = await fetch(`/api/ai-director/jobs/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Failed to delete generated script.");
      }
      setRecentJobs((prev) => prev.filter((item) => item.id !== jobId));
      setStatusMessage("Deleted generated script.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to delete generated script.");
    } finally {
      setDeletingJobId(null);
    }
  }

  async function handleRegenerateSingleClip(
    jobId: string,
    sceneIndex: number,
    durationSec: number
  ) {
    setError(null);
    const key = `${jobId}-${sceneIndex}`;
    setRegeneratingClipKey(key);
    try {
      const res = await fetch("/api/ai-director/regenerate-clip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId,
          sceneIndex,
          visualPrompt: editVisualPrompt,
          narration: editNarration,
          durationSeconds: durationSec || 10,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to regenerate clip.");
      }
      if (typeof json?.remainingCredits === "number") {
        setCreditBalance(json.remainingCredits);
      }
      setEditingJobId(null);
      setEditingSceneIndex(null);
      await refreshAccountAndJobs();
      if (createdResult?.jobId === jobId && json?.job?.storyboard_json) {
        setCreatedResult((prev) =>
          prev ? { ...prev, storyboard: json.job.storyboard_json } : prev
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Clip regeneration failed.");
      await refreshAccountAndJobs();
    } finally {
      setRegeneratingClipKey(null);
    }
  }

  async function handleApproveScript(job: GeneratedJobItem) {
    setError(null);
    setApprovingJobId(job.id);
    try {
      const res = await fetch("/api/ai-director/approve-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          storyboard: job.storyboard_json,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to approve script.");
      }
      await refreshAccountAndJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Script approval failed.");
    } finally {
      setApprovingJobId(null);
    }
  }

async function handleCombineClipsAndPublish(job: GeneratedJobItem) {
    setError(null);
    setStitchingJobId(job.id);
    try {
      const targetIds =
        selectedAccountIds.length > 0
          ? selectedAccountIds
          : job.target_account_ids || [];

      const res = await fetch("/api/ai-director/stitch-publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          targetAccountIds: targetIds,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to combine clips and publish.");
      }
      await refreshAccountAndJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stitch and publish failed.");
    } finally {
      setStitchingJobId(null);
    }
  }

    async function handleConfirmPauseJob(jobId: string) {
    setError(null);
    setPausingJobId(jobId);
    try {
      const res = await fetch(`/api/ai-director/jobs/${encodeURIComponent(jobId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "pause",
          feedback: pauseFeedbackText.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to pause this content.");
      }
      setPauseModalJobId(null);
      setPauseFeedbackText("");
      await refreshAccountAndJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause content.");
    } finally {
      setPausingJobId(null);
    }
  }

  async function handleResumeJob(jobId: string) {
    setError(null);
    setPausingJobId(jobId);
    try {
      const res = await fetch(`/api/ai-director/jobs/${encodeURIComponent(jobId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resume" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to resume this content.");
      }
      await refreshAccountAndJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resume content.");
    } finally {
      setPausingJobId(null);
    }
  }

  function openWorkflowNextDayEditor(wf: Record<string, unknown>) {
    const brief =
      wf.detailed_brief && typeof wf.detailed_brief === "object"
        ? (wf.detailed_brief as Record<string, unknown>)
        : {};
    const pending =
      brief._pending_next_day && typeof brief._pending_next_day === "object"
        ? ((brief._pending_next_day as { settings?: Record<string, unknown> }).settings || {})
        : {};
    const pendingBrief =
      pending.detailed_brief && typeof pending.detailed_brief === "object"
        ? (pending.detailed_brief as Record<string, unknown>)
        : brief;

    setEditingWorkflowId(String(wf.id || ""));
    setEditWorkflowName(String(wf.name || ""));
    setEditWorkflowConcept(String(pendingBrief.coreIdea || brief.coreIdea || ""));
    setEditWorkflowScript(String(pendingBrief.storyArcNotes || brief.storyArcNotes || ""));
    setEditWorkflowTone(String(pendingBrief.charactersAndTone || brief.charactersAndTone || ""));
  }

  async function handleSaveNextDayWorkflowEdit(wf: Record<string, unknown>) {
    const wfId = String(wf.id || "");
    if (!wfId) return;
    setSavingWorkflowEdit(true);
    setError(null);
    try {
      const currentBrief =
        wf.detailed_brief && typeof wf.detailed_brief === "object"
          ? (wf.detailed_brief as Record<string, unknown>)
          : {};

      const res = await fetch("/api/ai-director/workflow", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: wfId,
          applyFromNextDay: true,
          settings: {
            detailed_brief: {
              ...currentBrief,
              coreIdea: editWorkflowConcept.trim(),
              storyArcNotes: editWorkflowScript.trim(),
              charactersAndTone: editWorkflowTone.trim(),
            },
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to schedule next-day workflow edit.");
      }
      setEditingWorkflowId(null);
      await refreshAccountAndJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save workflow edit.");
    } finally {
      setSavingWorkflowEdit(false);
    }
  }

  async function handleRetryInitialRun() {
    if (!createdResult) return;
    setRetryingRun(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const runRes = await fetch("/api/ai-director/run-daily", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowId: createdResult.workflowId, runDate: today }),
      });
      const runJson = await runRes.json().catch(() => ({}));
      const sb: StoryboardPreview | undefined =
        runJson?.storyboard || runJson?.job?.storyboard_json;
      await refreshAccountAndJobs();
      setCreatedResult((prev) =>
        prev
          ? {
              ...prev,
              jobId: runJson?.job?.id || prev.jobId,
              storyboard: sb ?? prev.storyboard,
              runSummary: runRes.ok
                ? `Initial generation completed for ${today} (status: ${
                    runJson?.job?.status || "completed"
                  }).`
                : `Retry returned: ${runJson?.error || "Model still busy, try again shortly."}`,
            }
          : prev
      );
    } finally {
      setRetryingRun(false);
    }
  }

  async function handleCreateAutomaticWorkflow() {
    setError(null);
    setSubmitting(true);

    try {
      const supabase = createClient();
      if (!supabase) {
        throw new Error("Supabase browser client is not configured.");
      }

      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        throw new Error("Please sign in to create an automated posting workflow.");
      }

      const safetyCheck = validateSafetyText(
        `${seriesName}\n${coreConcept}\n${creativeNotes}\n${scriptOutline}\n${hookAndCta}`
      );
      if (!safetyCheck.allowed) {
        throw new Error(safetyCheck.reason);
      }

      if (!coreConcept.trim() && !scriptOutline.trim()) {
        throw new Error(
          "Please provide a core video concept or a detailed script before creating the workflow."
        );
      }

      if (selectedDays.length === 0) {
        throw new Error("Select at least one posting day in Step 4.");
      }

      if (runFirstNow && creditBalance !== null && creditBalance < 1) {
        throw new Error(
          "Insufficient credits (0 remaining). Add credits or uncheck immediate generation."
        );
      }

      const safeDuration = clampDuration(durationSeconds);
      const categoryLabel =
        selectedPlanId === "custom" && customCategoryName.trim()
          ? customCategoryName.trim()
          : activePlan.label;

      const resolvedName =
        seriesName.trim() || `${categoryLabel} Automated Video Series`;

      const referenceLinks = referenceLinksText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      const combinedBriefText = [
        `Category: ${categoryLabel}`,
        `Publishing Mode: ${
          autoPublish ? "Publish video automatically" : "Ask approval before posting"
        }`,
        `Target Account IDs: ${selectedAccountIds.join(", ") || "All connected"}`,
        creativeNotes.trim() ? `Creative Notes: ${creativeNotes.trim()}` : "",
        coreConcept.trim() ? `Core Concept: ${coreConcept.trim()}` : "",
        photoUsageRule.trim() ? `Image Usage Rule: ${photoUsageRule.trim()}` : "",
        scriptOutline.trim() ? `Script & Scene Breakdown:\n${scriptOutline.trim()}` : "",
        hookAndCta.trim() ? `Hook & Call to Action: ${hookAndCta.trim()}` : "",
        referenceLinks.length > 0
          ? `Reference Video Links:\n${referenceLinks.join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      const { data: wfData, error: wfError } = await supabase
        .from("workflows")
        .insert({
          user_id: user.id,
          name: resolvedName,
          source: "ai_generated",
          mode: "ai_generated",
          status: "active",
          active: true,
          description: combinedBriefText.slice(0, 1000),
        })
        .select("*")
        .single();

      if (wfError || !wfData?.id) {
        throw new Error(wfError?.message || "Failed to create workflow record.");
      }

      const workflowId: string = wfData.id;

      const uploadedAssets: ReferenceAsset[] = [];
      const lockSameImage = /same image|all generated videos|consistent|lock/i.test(
        photoUsageRule
      );

      if (photos.length > 0) {
        const formData = new FormData();
        formData.append("workflowId", workflowId);
        formData.append("uploadDescription", photoUsageRule.trim() || resolvedName);
        for (const p of photos) {
          formData.append("files", p.file, p.name);
        }

        const uploadRes = await fetch("/api/workflows/upload-content", {
          method: "POST",
          body: formData,
        });

        const uploadJson = await uploadRes.json().catch(() => ({}));
        if (!uploadRes.ok) {
          throw new Error(uploadJson?.error || "Failed to upload reference image.");
        }
        const urls: string[] = Array.isArray(uploadJson?.urls)
          ? uploadJson.urls
          : Array.isArray(uploadJson?.items)
          ? uploadJson.items
              .map((i: { image_url?: string; file_url?: string }) => i.image_url || i.file_url)
              .filter(Boolean)
          : [];

        urls.forEach((url, index) => {
          uploadedAssets.push({
            id: `asset-${index + 1}`,
            url,
            kind: selectedPlanId === "business" ? "product" : "character",
            label: photos[index]?.name || `Reference Asset ${index + 1}`,
            lockAcrossRuns: lockSameImage,
          });
        });
      }

      const patchRes = await fetch("/api/ai-director/workflow", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId,
          settings: {
            content_format: contentFormat,
            visual_style: activePlan.style,
            audio_mode: contentFormat === "image" ? "mute" : soundDialogueMode === "dialogue_and_sound" ? "voiceover_music" : soundDialogueMode === "sound_only" ? "music_only" : "mute",
            aspect_ratio: aspectRatio,
            duration_seconds: safeDuration,
            voice_config: {
              language: outputLanguage || "en",
              preset:
                selectedReelTone === "custom"
                  ? customReelTone.trim() || "warm_clear"
                  : selectedReelTone || (soundDialogueMode === "dialogue_and_sound" ? "energetic_creator" : "warm_clear"),
            },
            auto_publish: autoPublish,
            detailed_brief: {
              goal: `${categoryLabel} automated short-form video workflow`,
              coreIdea: coreConcept.trim() || scriptOutline.trim().slice(0, 300),
              charactersAndTone:
                [
                  audienceAndTone.trim(),
                  contentFormat === "video"
                    ? `Tone: ${selectedReelTone === "custom" ? customReelTone.trim() || "Warm & Friendly" : selectedReelTone}`
                    : "",
                  creativeNotes.trim() ? `Creative notes: ${creativeNotes.trim()}` : "",
                  photoUsageRule.trim() ? `Image rule: ${photoUsageRule.trim()}` : "",
                  targetMarket.trim() ? `Target market: ${targetMarket.trim()}` : "",
                  userTimezone.trim() ? `Timezone: ${userTimezone.trim()}` : "",
                ]
                  .filter(Boolean)
                  .join(" | ") || categoryLabel,
              pacingAndCta:
                hookAndCta.trim() ||
                "Clear opening hook within the first 2 seconds and a direct call to action",
              avoidRules: "",
              targetMarket: targetMarket.trim() || "Global",
              timezone: userTimezone.trim() || "UTC",
              storyArcNotes: [
                scriptOutline.trim(),
                referenceLinks.length > 0
                  ? `Reference videos:\n${referenceLinks.join("\n")}`
                  : "",
              ]
                .filter(Boolean)
                .join("\n\n"),
            },
            reference_assets: uploadedAssets,
          },
        }),
      });

      if (!patchRes.ok) {
        const patchErr = await patchRes.json().catch(() => ({}));
        throw new Error(patchErr?.error || "Failed to save video generation settings.");
      }

      const normalizedTime =
        postTime.length === 5 ? `${postTime}:00` : postTime || "10:00:00";
      const nowIso = new Date().toISOString();

      const slotRows = selectedDays.map((dayOfWeek, idx) => ({
        workflow_id: workflowId,
        user_id: user.id,
        day_of_week: dayOfWeek,
        slot_number: idx + 1,
        post_time: normalizedTime,
        content_type: contentFormat === "image" ? "image" : "reel",
        enabled: true,
        updated_at: nowIso,
      }));

      const { error: slotError } = await supabase
        .from("workflow_schedule_slots")
        .insert(slotRows);

      if (slotError) {
        throw new Error(
          `Workflow was created, but schedule slots could not be saved: ${slotError.message}`
        );
      }

      let runSummary: string | undefined;
      let generatedStoryboard: StoryboardPreview | undefined;
      let createdJobId: string | undefined;

      const isNearTermSchedule = (() => {
        const [hh, mm] = String(postTime || "10:00").split(":").map(Number);
        if (Number.isNaN(hh) || Number.isNaN(mm)) return false;
        const target = new Date();
        target.setHours(hh, mm, 0, 0);
        const diffMins = (target.getTime() - Date.now()) / 60_000;
        return diffMins >= 0 && diffMins <= 25;
      })();

      if (runFirstNow || isNearTermSchedule) {
        const today = new Date().toISOString().slice(0, 10);
        for (let attempt = 1; attempt <= 3; attempt++) {
          setStatusMessage(
            attempt === 1
              ? "Triggering initial video generation..."
              : `Model experiencing high demand — retrying automatically (${attempt}/3)...`
          );
          const runRes = await fetch("/api/ai-director/run-daily", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              workflowId,
              runDate: today,
              soundDialogueMode,
              language: outputLanguage,
              timezone: userTimezone,
              fastTrack: isNearTermSchedule,
            }),
          });
          const runJson = await runRes.json().catch(() => ({}));
          if (runRes.ok) {
            createdJobId = runJson?.job?.id;
            generatedStoryboard = runJson?.storyboard || runJson?.job?.storyboard_json;
            runSummary = `Initial generation completed for ${today} (${
              autoPublish
                ? "queued for scheduled auto-publish"
                : "awaiting your approval before posting"
            }).`;
            break;
          }
          const errText = String(runJson?.error || "");
          const isTransient = /503|UNAVAILABLE|high demand|overloaded|429/i.test(errText);
          if (!isTransient || attempt === 3) {
            runSummary = `Workflow and schedule saved. Initial run returned: ${
              errText || "check AI Director configuration"
            }.`;
            break;
          }
          await new Promise((r) => setTimeout(r, 2500 * attempt));
        }
        setStatusMessage(null);
      }

      await refreshAccountAndJobs();

      setCreatedResult({
        workflowId,
        jobId: createdJobId,
        name: resolvedName,
        slotsCount: slotRows.length,
        runSummary,
        storyboard: generatedStoryboard,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to create automated posting workflow."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto w-full w-full space-y-8 px-4 py-8 text-white sm:px-6 lg:px-8">
        {/* COLORFUL AUTOPILOT STUDIO HEADER */}
        <div
          className="rounded-3xl border p-6 sm:p-8"
          style={{
            background:
              "linear-gradient(135deg, rgba(16,185,129,0.16) 0%, var(--card) 52%, rgba(124,92,255,0.2) 100%)",
            borderColor: "var(--border)",
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-widest text-[#6EE7B7]">
                ⟳ Postoll Autopilot Engine
              </p>
              <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                Automated Video Posting Setup
              </h1>
              <p className="text-sm text-neutral-300">
                Generates content 30 minutes before scheduled slots. Full run: 1 credit · Single clip regen: 1 credit · Auto-refunded on failure.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs">
                <span className="text-emerald-200">Credit Balance:</span>
                <strong className="text-sm font-black text-white">
                  {loadingAccountData
                    ? "..."
                    : !isSignedIn
                    ? "Sign in required"
                    : creditBalance ?? 0}
                </strong>
                {isSignedIn ? (
                  <button
                    type="button"
                    onClick={() => setBuyCreditsOpen((prev) => !prev)}
                    className="ml-1 rounded-lg bg-[#7C5CFF] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#6A48F5]"
                  >
                    + Buy Credits
                  </button>
                ) : (
                  <Link
                    href="/login"
                    className="ml-1 rounded-lg bg-[#7C5CFF] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#6A48F5]"
                  >
                    Login
                  </Link>
                )}
              </div>

              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-black/30 px-4 py-2 text-xs font-bold text-white transition-colors hover:border-white/45 sm:text-sm"
              >
                <span>←</span>
                <span>Back to Home</span>
              </Link>
            </div>
          </div>
        </div>

        {buyCreditsOpen && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/20 bg-[#141414] p-4 text-sm">
            <div className="space-y-0.5">
              <div className="font-semibold text-white">Purchase / Top Up Credits</div>
              <p className="text-xs text-neutral-400">
                Adds credits immediately to the currently signed-in user&apos;s balance and records a purchase ledger entry.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[10, 25, 50, 100].map((pack) => (
                <button
                  key={pack}
                  type="button"
                  onClick={() => setCreditPackAmount(pack)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                    creditPackAmount === pack
                      ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                      : "border-white/20 bg-[#111111] text-neutral-200 hover:border-white/40"
                  }`}
                >
                  +{pack}
                </button>
              ))}
              <button
                type="button"
                disabled={buyingCredits}
                onClick={async () => {
                  setError(null);
                  setBuyingCredits(true);
                  try {
                    const res = await fetch("/api/billing/me", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        credits: creditPackAmount,
                        note: `Purchased +${creditPackAmount} credits`,
                      }),
                    });
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      throw new Error(json?.error || "Failed to add credits.");
                    }
                    if (typeof json?.credits === "number") {
                      setCreditBalance(json.credits);
                    }
                    setBuyCreditsOpen(false);
                  } catch (err) {
                    setError(
                      err instanceof Error ? err.message : "Could not purchase credits."
                    );
                  } finally {
                    setBuyingCredits(false);
                  }
                }}
                className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-bold text-black hover:bg-emerald-300 disabled:opacity-50"
              >
                {buyingCredits ? "Adding..." : `Add ${creditPackAmount} Credits`}
              </button>
            </div>
          </div>
        )}

        {/* Pending Approval Notification Banner */}
        {pendingApprovalJobs.length > 0 && (
          <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-100">
            <div className="font-semibold">
              Approval Needed: {pendingApprovalJobs.length} generated video plan(s) waiting for review
            </div>
            <p className="mt-1 text-xs text-amber-200/90">
              Review individual clips below, regenerate any single clip if needed, and click{" "}
              <strong>Combine Clips &amp; Publish</strong> to post to your selected accounts.
            </p>
          </div>
        )}

        {/* Step Navigation */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { num: 1, title: "1. Plan & Direction" },
            { num: 2, title: "2. Media & Image Rule" },
            { num: 3, title: "3. Script & References" },
            { num: 4, title: "4. Schedule & Specs" },
          ].map((item) => {
            const active = step === item.num;
            const done = step > item.num;
            return (
              <button
                key={item.num}
                type="button"
                onClick={() => {
                  if (!createdResult) setStep(item.num as 1 | 2 | 3 | 4);
                }}
                className={`rounded-xl border px-3.5 py-3 text-left text-xs font-bold transition-colors ${
                  active
                    ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                    : done
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : "border-white/15 bg-[#111111] text-neutral-300 hover:border-white/30"
                }`}
              >
                {item.title}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/50 bg-red-500/15 p-4 text-sm text-red-200">
            {error}
          </div>
        )}

        {createdResult ? (
          <div className="space-y-4 rounded-2xl border border-white/15 bg-[#111111] p-6">
            <h2 className="text-xl font-bold text-white">
              Automated Video Workflow Created
            </h2>
            <p className="text-sm text-neutral-300">
              <strong className="text-white">{createdResult.name}</strong> is active with{" "}
              <strong className="text-white">{createdResult.slotsCount}</strong> scheduled posting slot(s).
            </p>
            {createdResult.runSummary && (
              <p className="rounded-xl border border-white/15 bg-[#161616] p-3.5 text-sm text-neutral-200">
                {createdResult.runSummary}
              </p>
            )}
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                disabled={retryingRun}
                onClick={handleRetryInitialRun}
                className="rounded-xl border border-white/25 bg-[#161616] px-4 py-2.5 text-sm font-semibold text-white hover:border-white/50 disabled:opacity-50"
              >
                {retryingRun ? "Retrying Generation..." : "Retry Initial Generation"}
              </button>
              <button
                type="button"
                onClick={resetBuilder}
                className="rounded-xl bg-[#7C5CFF] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#6A48F5]"
              >
                Create Another Workflow
              </button>
              <Link
                href="/"
                className="rounded-xl border border-white/20 bg-[#161616] px-4 py-2.5 text-sm font-medium text-white hover:border-white/40"
              >
                Return to Home
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6 rounded-2xl border border-white/15 bg-[#111111] p-6">
            {/* STEP 1 */}
            {step === 1 && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-white">
                    Plan Category &amp; Creative Direction
                  </h2>
                  <p className="text-sm text-neutral-300">
                    Choose your output format and define your series details, audience, and creative direction.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Output Format
                  </label>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setContentFormat("video")}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        contentFormat === "video"
                          ? "border-[#7C5CFF] bg-[#7C5CFF]/15 text-white"
                          : "border-white/15 bg-[#161616] text-neutral-200 hover:border-white/35"
                      }`}
                    >
                      <div className="text-sm font-bold">Reel / Short Video</div>
                      <p className="mt-1 text-xs text-neutral-300">
                        Multi-scene storyboard, voice/audio options, clip rendering, and stitched video output.
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setContentFormat("image")}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        contentFormat === "image"
                          ? "border-[#7C5CFF] bg-[#7C5CFF]/15 text-white"
                          : "border-white/15 bg-[#161616] text-neutral-200 hover:border-white/35"
                      }`}
                    >
                      <div className="text-sm font-bold">Static Image Post</div>
                      <p className="mt-1 text-xs text-neutral-300">
                        Single high-impact image post with caption &amp; direct publish—skips video clip stitching.
                      </p>
                    </button>
                  </div>
                </div>

                {selectedPlanId === "custom" && (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Custom Plan Category
                    </label>
                    <input
                      type="text"
                      value={customCategoryName}
                      onChange={(e) => setCustomCategoryName(e.target.value)}
                      placeholder="Enter custom category name"
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Series / Workflow Name
                    </label>
                    <input
                      type="text"
                      value={seriesName}
                      onChange={(e) => setSeriesName(e.target.value)}
                      placeholder="e.g., Weekly Product Spotlight"
                      className={inputClass}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      {contentFormat === "video" ? "Target Audience" : "Target Audience & Tone"}
                    </label>
                    <input
                      type="text"
                      value={audienceAndTone}
                      onChange={(e) => setAudienceAndTone(e.target.value)}
                      placeholder={
                        contentFormat === "video"
                          ? "e.g., Small business owners, skincare buyers, tech founders"
                          : "e.g., Small business owners; clear and friendly"
                      }
                      className={inputClass}
                    />
                  </div>
                </div>

                {contentFormat === "video" && (
                  <div className="grid grid-cols-1 gap-4 rounded-2xl border border-white/15 bg-[#161616] p-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-neutral-100">
                        Reel Language (AI Voice &amp; Script)
                      </label>
                      <select
                        value={outputLanguage}
                        onChange={(e) => setOutputLanguage(e.target.value)}
                        className={inputClass}
                      >
                        {[
                          { code: "en", label: "English" },
                          { code: "es", label: "Spanish (Español)" },
                          { code: "hi", label: "Hindi (हिन्दी)" },
                          { code: "fr", label: "French (Français)" },
                          { code: "de", label: "German (Deutsch)" },
                          { code: "pt", label: "Portuguese (Português)" },
                          { code: "ar", label: "Arabic (العربية)" },
                          { code: "ja", label: "Japanese (日本語)" },
                          { code: "ko", label: "Korean (한국어)" },
                          { code: "zh", label: "Mandarin Chinese (中文)" },
                          { code: "it", label: "Italian (Italiano)" },
                          { code: "nl", label: "Dutch (Nederlands)" },
                          { code: "tr", label: "Turkish (Türkçe)" },
                          { code: "ta", label: "Tamil (தமிழ்)" },
                          { code: "te", label: "Telugu (తెలుగు)" },
                          { code: "bn", label: "Bengali (বাংলা)" },
                          { code: "mr", label: "Marathi (मराठी)" },
                          { code: "id", label: "Indonesian (Bahasa Indonesia)" },
                          { code: "vi", label: "Vietnamese (Tiếng Việt)" },
                          { code: "th", label: "Thai (ไทย)" },
                        ].map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-neutral-100">
                        Voice &amp; Delivery Tone
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {[
                          "Warm & Friendly",
                          "Energetic & Bold",
                          "Calm & Clear",
                          "Storytelling & Emotional",
                          "Witty & Conversational",
                          "Luxury & Refined",
                        ].map((tone) => {
                          const active = selectedReelTone === tone;
                          return (
                            <button
                              key={tone}
                              type="button"
                              onClick={() => setSelectedReelTone(tone)}
                              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                active
                                  ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                                  : "border-white/20 bg-[#111111] text-neutral-200 hover:border-white/40"
                              }`}
                            >
                              {tone}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setSelectedReelTone("custom")}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                            selectedReelTone === "custom"
                              ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                              : "border-white/20 bg-[#111111] text-neutral-200 hover:border-white/40"
                          }`}
                        >
                          + Custom
                        </button>
                      </div>

                      {selectedReelTone === "custom" && (
                        <input
                          type="text"
                          value={customReelTone}
                          onChange={(e) => setCustomReelTone(e.target.value)}
                          placeholder="e.g., Confident founder explaining a product demo"
                          className={`${inputClass} mt-2`}
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Core Topic &amp; Video Objective
                  </label>
                  <input
                    type="text"
                    value={coreConcept}
                    onChange={(e) => setCoreConcept(e.target.value)}
                    placeholder="e.g., Demonstrate practical workflows in short vertical videos"
                    className={inputClass}
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Additional Creative Requirements (Optional)
                  </label>
                  <textarea
                    rows={3}
                    value={creativeNotes}
                    onChange={(e) => setCreativeNotes(e.target.value)}
                    placeholder="Specify visual palette, character traits, or styling guidelines..."
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            {/* STEP 2 */}
            {step === 2 && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-white">
                    Reference Photos &amp; Image Usage Rule (Optional)
                  </h2>
                  <p className="text-sm text-neutral-300">
                    {contentFormat === "image" ? "Optional: upload reference or product photos and choose how they should be applied to your static images." : "Optional: upload reference or product photos and specify whether the system should reuse the same image or vary images across videos."}
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Upload Reference Images
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handlePhotoChange}
                    className="block w-full rounded-xl border border-white/20 bg-[#141414] p-3 text-sm text-neutral-200 file:mr-4 file:rounded-lg file:border-0 file:bg-[#7C5CFF] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
                  />
                </div>

                {photos.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {photos.map((photo) => (
                      <div
                        key={photo.id}
                        className="overflow-hidden rounded-xl border border-white/15 bg-[#161616]"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.previewUrl}
                          alt={photo.name}
                          className="h-28 w-full object-cover"
                        />
                        <div className="flex items-center justify-between gap-2 p-2.5 text-xs">
                          <span className="truncate text-neutral-200">{photo.name}</span>
                          <button
                            type="button"
                            onClick={() => removePhoto(photo.id)}
                            className="text-red-300 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-3">
                  <label className="block text-sm font-medium text-neutral-100">
                    Suggested Image Usage Rules
                  </label>
                  <div className="flex flex-wrap gap-2">
{(contentFormat === "image" ? ["Use this same image as the visual reference for the post", "Use different reference images across scheduled posts", "Keep the subject and product styling consistent with the uploaded image", "Cycle through uploaded reference images across scheduled posts"] : PHOTO_RULE_PRESETS).map((preset) => {
                      const active = photoUsageRule === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPhotoUsageRule(preset)}
                          className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                            active
                              ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                              : "border-white/20 bg-[#161616] text-neutral-200 hover:border-white/40"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>

                  <label className="block pt-1 text-sm font-medium text-neutral-100">
                    Image Usage Instructions
                  </label>
                  <textarea
                    rows={3}
                    value={photoUsageRule}
                    onChange={(e) => setPhotoUsageRule(e.target.value)}
                    placeholder={contentFormat === "image" ? "Optional: describe how uploaded images should guide your generated static image..." : "Optional: describe how uploaded photos should be applied across generated videos..."}
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            {/* STEP 3 */}
            {step === 3 && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-white">
                    {contentFormat === "image"
                      ? "Image Script & Reference Image / Video URLs"
                      : "Detailed Script & Reference Image / Video Links"}
                  </h2>
                  <p className="text-sm text-neutral-300">
                    {contentFormat === "image"
                      ? "Write the script or visual prompt to generate your image, plus optional reference image or video URLs."
                      : "Provide a structured script or scene plan for accurate video generation, plus optional reference image or video URLs."}
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    {contentFormat === "image"
                      ? "Image Script / Generation Prompt"
                      : "Detailed Script / Scene-by-Scene Content Plan"}
                  </label>
                  <textarea
                    rows={contentFormat === "image" ? 5 : 7}
                    value={scriptOutline}
                    onChange={(e) => setScriptOutline(e.target.value)}
                    placeholder={
                      contentFormat === "image"
                        ? "Describe the subject, composition, lighting, colors, setting, and details to generate the image..."
                        : "Outline the opening hook, scene progression, narration/voiceover lines, on-screen visuals, and closing takeaway..."
                    }
                    className={inputClass}
                  />
                </div>

                {contentFormat !== "image" && (
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Hook &amp; Call to Action (Optional)
                    </label>
                    <input
                      type="text"
                      value={hookAndCta}
                      onChange={(e) => setHookAndCta(e.target.value)}
                      placeholder="e.g., Open with the core problem statement; close with a prompt to comment or visit the link"
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Reference Image / Video URLs (Optional — one link per line)
                  </label>
                  <textarea
                    rows={3}
                    value={referenceLinksText}
                    onChange={(e) => setReferenceLinksText(e.target.value)}
                    placeholder={"https://example.com/reference-image.jpg\nhttps://www.youtube.com/watch?v=example"}
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            {/* STEP 4 */}
            {step === 4 && (
              <div className="space-y-6">
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-white">
                    Posting Schedule, Target Accounts &amp; Specifications
                  </h2>
                  <p className="text-sm text-neutral-300">
                    Scheduled time ({postTime}): ~10m fast-track for newly created near-term slots; otherwise starts at T-8h, ready in card by T-4h, and approval alert at T-1h.
                  </p>
                </div>

                <div className="space-y-2 rounded-xl border border-white/15 bg-[#161616] p-4">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-semibold text-white">
                      Target Accounts (Post only to selected accounts)
                    </label>
                    <Link
                      href="/accounts"
                      className="text-xs font-medium text-[#C4B5FD] underline hover:text-white"
                    >
                      Manage Accounts
                    </Link>
                  </div>

                  {connectedAccounts.length === 0 ? (
                    <p className="text-xs text-neutral-400">
                      No active connected accounts found yet. Connect accounts on the{" "}
                      <Link href="/accounts" className="text-white underline">
                        Accounts page
                      </Link>{" "}
                      to target specific channels.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {connectedAccounts.map((acct) => {
                        const checked = selectedAccountIds.includes(acct.id);
                        return (
                          <button
                            key={acct.id}
                            type="button"
                            onClick={() => toggleAccountSelection(acct.id)}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                              checked
                                ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                                : "border-white/20 bg-[#111111] text-neutral-300 hover:border-white/40"
                            }`}
                          >
                            {acct.platform}: {acct.account_name || acct.account_id || "Connected"}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label className="block text-sm font-medium text-neutral-100">
                    Publishing Days
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {DAYS.map((day) => {
                      const active = selectedDays.includes(day.value);
                      return (
                        <button
                          key={day.value}
                          type="button"
                          onClick={() => toggleDay(day.value)}
                          className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors ${
                            active
                              ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                              : "border-white/20 bg-[#161616] text-neutral-200 hover:border-white/40"
                          }`}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  className={`grid grid-cols-1 gap-4 ${
                    isImageMode ? "sm:grid-cols-2" : "sm:grid-cols-3"
                  }`}
                >
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Scheduled Time
                    </label>
                    <select
                      value={postTime}
                      onChange={(e) => setPostTime(e.target.value)}
                      className={inputClass}
                    >
                      {normalizedTimeOptions.map((slot) => (
                        <option key={slot.value} value={slot.value}>
                          {slot.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Aspect Ratio
                    </label>
                    <select
                      value={aspectRatio}
                      onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                      className={inputClass}
                    >
                      <option value="9:16">9:16 (Vertical Reels / Shorts)</option>
                      <option value="16:9">16:9 (Widescreen / YouTube)</option>
                      <option value="1:1">1:1 (Square)</option>
                      <option value="4:5">4:5 (Portrait Feed)</option>
                    </select>
                  </div>

                  {!isImageMode && (
                    <div className="space-y-2">
                      <label className="block text-sm font-medium text-neutral-100">
                        Video Duration
                      </label>
                      <select
                        value={durationSeconds}
                        onChange={(e) =>
                          setDurationSeconds(clampDuration(Number(e.target.value)))
                        }
                        className={inputClass}
                      >
                        <option value={15}>15s</option>
                        <option value={30}>30s (Max)</option>
                      </select>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Output Language
                    </label>
                    <select
                      value={outputLanguage}
                      onChange={(e) => setOutputLanguage(e.target.value)}
                      className={inputClass}
                    >
                      <option value="en">English (en)</option>
                      <option value="es">Spanish (es)</option>
                      <option value="fr">French (fr)</option>
                      <option value="de">German (de)</option>
                      <option value="pt">Portuguese (pt)</option>
                      <option value="hi">Hindi (hi)</option>
                      <option value="ar">Arabic (ar)</option>
                      <option value="ja">Japanese (ja)</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Target Market
                    </label>
                    <input
                      type="text"
                      value={targetMarket}
                      onChange={(e) => setTargetMarket(e.target.value)}
                      placeholder="e.g. Global, US, UK, EU, India"
                      className={inputClass}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="block text-sm font-medium text-neutral-100">
                      Timezone
                    </label>
                    <input
                      type="text"
                      value={userTimezone}
                      onChange={(e) => setUserTimezone(e.target.value)}
                      placeholder="e.g. America/New_York, Europe/Amsterdam"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#7C5CFF]/35 bg-[#7C5CFF]/10 px-4 py-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-white">
                      Credit-Safe Pre-Render Flow
                    </div>
                    <div className="text-neutral-300">
                      Step 1 drafts &amp; audits the storyboard first (1 credit). Video clips ({durationSeconds === 30 ? "4 clips" : "2 clips"}) only render after script verification, with automatic refunds if any render fails.
                    </div>
                  </div>
                  <div className="shrink-0 rounded-lg border border-white/15 bg-[#111111] px-3 py-1.5 font-semibold text-[#C4B5FD]">
                    Script Audit: 1 credit
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-white/15 bg-[#161616] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-white">
                        {autoPublish
                          ? "Publish video automatically"
                          : "Ask approval before posting"}
                      </div>
                      <p className="text-xs text-neutral-300">
                        {autoPublish
                          ? "Clips generate 7–8 hours ahead (with automatic retry if any issue occurs), combine, and publish at scheduled slot times."
                          : "Clips generate 7–8 hours ahead and wait for your review or clip edits before combining & posting."}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoPublish}
                      onClick={() => setAutoPublish((prev) => !prev)}
                      className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                        autoPublish
                          ? "border-[#7C5CFF] bg-[#7C5CFF]"
                          : "border-white/30 bg-[#262626]"
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                          autoPublish ? "translate-x-7" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setAutoPublish(true)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                        autoPublish
                          ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                          : "border-white/15 bg-[#111111] text-neutral-300 hover:border-white/35"
                      }`}
                    >
                      Publish video automatically
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoPublish(false)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                        !autoPublish
                          ? "border-[#7C5CFF] bg-[#7C5CFF] text-white"
                          : "border-white/15 bg-[#111111] text-neutral-300 hover:border-white/35"
                      }`}
                    >
                      Ask approval before posting
                    </button>
                  </div>
                </div>

                <div className="pt-1">
                  <label className="flex items-center gap-2.5 text-sm text-neutral-200">
                    <input
                      type="checkbox"
                      checked={runFirstNow}
                      onChange={(e) => setRunFirstNow(e.target.checked)}
                      className="h-4 w-4 accent-[#7C5CFF]"
                    />
                    <span>Run initial video generation immediately (1 credit)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Footer Controls */}
            <div className="flex items-center justify-between border-t border-white/15 pt-5">
              <button
                type="button"
                disabled={step === 1 || submitting}
                onClick={() =>
                  setStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : 1))
                }
                className="rounded-xl border border-white/20 bg-[#161616] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:border-white/40 disabled:opacity-40"
              >
                Back
              </button>

              {step < 4 ? (
                <button
                  type="button"
                  onClick={() => setStep((prev) => ((prev + 1) as 1 | 2 | 3 | 4))}
                  className="rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#6A48F5]"
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleCreateAutomaticWorkflow}
                  className="rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#6A48F5] disabled:opacity-50"
                >
                  {submitting ? statusMessage || "Creating..." : "Create Workflow"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Animated Live Generation Card when creating/running */}
        {(submitting || retryingRun || recentJobs.some((j) => ["scripting", "generating", "rendering", "stitching"].includes(String(j.status || "").toLowerCase()))) && (
          <div className="space-y-4 rounded-2xl border border-[#7C5CFF]/50 bg-[#12111C] p-6 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="inline-block h-3.5 w-3.5 animate-ping rounded-full bg-[#7C5CFF]" />
                <div>
                  <h2 className="text-base font-bold text-white">
                    {contentFormat === "image"
                      ? "AI Production Manager Generating Static Post..."
                      : "AI Production Manager Generating & Combining Video..."}
                  </h2>
                  <p className="text-xs text-neutral-300">
                    {statusMessage ||
                      "Coordinating connected creative apps in real time until final media is ready..."}
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-[#7C5CFF]/40 bg-[#7C5CFF]/15 px-3 py-1 text-xs font-semibold text-[#C4B5FD]">
                Scheduled: {postTime} ({userTimezone})
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {[
                { app: "AI Director & Manager", state: "Planning & QA" },
                {
                  app: contentFormat === "image" ? "Static Visual Engine" : "Clip & Scene Engine",
                  state: "Rendering Assets",
                },
                {
                  app: contentFormat === "image" ? "Caption & Layout" : "Voice & Video Stitcher",
                  state: "Assembling Output",
                },
                {
                  app: `Target Channels (${selectedAccountIds.length || connectedAccounts.length || 0})`,
                  state: autoPublish ? "Auto-Post Queue" : "Approval Queue",
                },
              ].map((node, idx) => (
                <div
                  key={idx}
                  className="animate-pulse rounded-xl border border-white/15 bg-[#171722] p-3 text-xs"
                >
                  <div className="font-semibold text-white">{node.app}</div>
                  <div className="mt-1 text-[11px] text-[#C4B5FD]">{node.state}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Saved Workflows Section with Next-Day-Onwards Editing */}
        {savedWorkflows.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-white/15 bg-[#111111] p-6">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-white">Active Workflows</h2>
              <p className="text-xs text-neutral-300">
                Click any workflow card to edit details. Edits apply automatically from the next day onwards without changing today&apos;s active run.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {savedWorkflows.map((wf) => {
                const wfId = String(wf.id || "");
                const brief =
                  wf.detailed_brief && typeof wf.detailed_brief === "object"
                    ? (wf.detailed_brief as Record<string, unknown>)
                    : {};
                const pendingNext =
                  brief._pending_next_day && typeof brief._pending_next_day === "object"
                    ? (brief._pending_next_day as { effectiveDate?: string })
                    : null;
                const isEditingWf = editingWorkflowId === wfId;

                return (
                  <div
                    key={wfId}
                    className="space-y-3 rounded-xl border border-white/15 bg-[#161616] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">
                          {String(wf.name || "Untitled Workflow")}
                        </div>
                        <div className="mt-0.5 text-xs text-neutral-400">
                          Format:{" "}
                          <strong className="text-neutral-200">
                            {String(wf.content_format || "video") === "image"
                              ? "Static Image"
                              : "Reel / Video"}
                          </strong>{" "}
                          · Time: <strong className="text-neutral-200">{postTime}</strong>
                          {pendingNext?.effectiveDate ? (
                            <span className="ml-2 rounded-full bg-[#7C5CFF]/20 px-2 py-0.5 text-[11px] font-semibold text-[#C4B5FD]">
                              Next-day edit from {pendingNext.effectiveDate}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          isEditingWf ? setEditingWorkflowId(null) : openWorkflowNextDayEditor(wf)
                        }
                        className="rounded-lg border border-white/20 bg-[#111111] px-3 py-1.5 text-xs font-semibold text-white hover:border-[#7C5CFF]"
                      >
                        {isEditingWf ? "Close" : "Edit (Next Day Onwards)"}
                      </button>
                    </div>

                    <p className="line-clamp-2 text-xs text-neutral-300">
                      {String(brief.coreIdea || brief.storyArcNotes || "Automated content workflow")}
                    </p>

                    {isEditingWf && (
                      <div className="space-y-2.5 border-t border-white/10 pt-3 text-xs">
                        <div className="text-[11px] font-semibold text-[#C4B5FD]">
                          Changes saved here apply from tomorrow onwards (today&apos;s post stays untouched).
                        </div>
                        <input
                          type="text"
                          value={editWorkflowConcept}
                          onChange={(e) => setEditWorkflowConcept(e.target.value)}
                          placeholder="Core topic / objective for upcoming days..."
                          className={inputClass}
                        />
                        <input
                          type="text"
                          value={editWorkflowTone}
                          onChange={(e) => setEditWorkflowTone(e.target.value)}
                          placeholder="Audience & tone / delivery style..."
                          className={inputClass}
                        />
                        <textarea
                          rows={2}
                          value={editWorkflowScript}
                          onChange={(e) => setEditWorkflowScript(e.target.value)}
                          placeholder="Updated script or visual prompt from next day onwards..."
                          className={inputClass}
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingWorkflowId(null)}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-neutral-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingWorkflowEdit}
                            onClick={() => handleSaveNextDayWorkflowEdit(wf)}
                            className="rounded-lg bg-[#7C5CFF] px-3.5 py-1.5 font-bold text-white hover:bg-[#6A48F5] disabled:opacity-50"
                          >
                            {savingWorkflowEdit ? "Saving..." : "Apply From Next Day Onwards"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Current Month Content Cards + Collapsible Past-Month Archive + Detail Modal */}
        {recentJobs.length > 0 && (() => {
          const currentMonthKey = new Date().toISOString().slice(0, 7);
          const currentMonthJobs = recentJobs.filter((j) =>
            String(j.run_date || j.created_at || "").startsWith(currentMonthKey)
          );
          const displayCurrentJobs =
            currentMonthJobs.length > 0 ? currentMonthJobs : recentJobs.slice(0, 4);

          const pastMap = new Map<string, GeneratedJobItem[]>();
          for (const j of recentJobs) {
            const mKey = String(j.run_date || j.created_at || "").slice(0, 7);
            if (mKey && mKey < currentMonthKey) {
              const arr = pastMap.get(mKey) || [];
              arr.push(j);
              pastMap.set(mKey, arr);
            }
          }
          const pastMonths = Array.from(pastMap.entries()).sort((a, b) =>
            b[0].localeCompare(a[0])
          );

          const selectedJob =
            recentJobs.find((j) => j.id === expandedJobId) || null;
          const selectedSb =
            selectedJob?.storyboard_json && typeof selectedJob.storyboard_json === "object"
              ? (selectedJob.storyboard_json as Record<string, unknown>)
              : {};
          const selectedScenes = Array.isArray(selectedJob?.storyboard_json?.scenes)
            ? selectedJob!.storyboard_json!.scenes!
            : [];

          const renderCard = (job: GeneratedJobItem) => {
            const sbObj =
              job.storyboard_json && typeof job.storyboard_json === "object"
                ? (job.storyboard_json as Record<string, unknown>)
                : {};
            const isGenerating = [
              "scripting",
              "generating",
              "rendering",
              "stitching",
            ].includes(String(job.status || "").toLowerCase());
            const isPaused = job.status === "paused" || Boolean(sbObj.paused);
            const isPosted =
              ["published", "posted"].includes(String(job.status || "").toLowerCase()) ||
              Boolean(sbObj.published_at);
            const mediaUrl =
              job.final_video_url ||
              (typeof sbObj.final_video_url === "string" ? sbObj.final_video_url : "") ||
              (typeof sbObj.image_url === "string" ? sbObj.image_url : "");
            const jobFormat = String(sbObj.content_format || contentFormat);

            return (
              <div
                key={job.id}
                onClick={() => {
                  if (isGenerating) return;
                  setExpandedJobId(job.id);
                }}
                className={`overflow-hidden rounded-2xl border bg-[#161616] transition-colors ${
                  isGenerating
                    ? "cursor-default border-[#7C5CFF]/60"
                    : "cursor-pointer border-white/15 hover:border-[#7C5CFF]"
                }`}
              >
                <div className="relative aspect-[9/16] max-h-64 w-full bg-[#101015]">
                  {isGenerating ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-4 text-center">
                      <span className="inline-block h-4 w-4 animate-ping rounded-full bg-[#7C5CFF]" />
                      <div className="text-xs font-bold text-white">
                        Postoll generating content...
                      </div>
                      <div className="animate-pulse text-[11px] text-[#C4B5FD]">
                        AI Director → Clips/Visuals → Stitcher → Accounts
                      </div>
                    </div>
                  ) : mediaUrl ? (
                    jobFormat === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={mediaUrl}
                        alt={job.storyboard_json?.hook || "Generated content"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <video
                        src={mediaUrl}
                        preload="metadata"
                        muted
                        playsInline
                        className="h-full w-full object-cover"
                      />
                    )
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 text-center">
                      <span className="text-xs font-semibold text-white">
                        {isPaused ? "Paused Content" : isPosted ? "Posted Content" : "Ready Preview"}
                      </span>
                      <span className="text-[11px] text-neutral-400">
                        Click card to inspect details
                      </span>
                    </div>
                  )}

                  <span
                    className={`absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      isPaused
                        ? "bg-amber-500 text-black"
                        : isPosted
                          ? "bg-emerald-500/90 text-black"
                          : isGenerating
                            ? "bg-[#7C5CFF] text-white"
                            : "bg-black/75 text-white"
                    }`}
                  >
                    {isPaused ? "Paused" : isPosted ? "Posted" : isGenerating ? "Generating" : "Ready"}
                  </span>
                </div>

                <div className="space-y-1 p-3.5">
                  <div className="line-clamp-1 text-xs font-bold text-white">
                    {job.storyboard_json?.hook || `Run ${job.run_date}`}
                  </div>
                  <div className="text-[11px] text-neutral-400">
                    {job.run_date} · {postTime}
                  </div>
                </div>
              </div>
            );
          };

          return (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-4">
                {displayCurrentJobs.map(renderCard)}
              </div>

              {pastMonths.length > 0 && (
                <div className="space-y-3 rounded-2xl border border-white/15 bg-[#111111] p-4">
                  {pastMonths.map(([monthKey, jobsInMonth]) => {
                    const isOpen = Boolean(expandedPastMonths[monthKey]);
                    return (
                      <div
                        key={monthKey}
                        className="rounded-xl border border-white/10 bg-[#161616] p-3.5"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPastMonths((prev) => ({
                              ...prev,
                              [monthKey]: !prev[monthKey],
                            }))
                          }
                          className="flex w-full items-center justify-between text-left text-xs font-bold text-white"
                        >
                          <span>
                            Archive: {monthKey} ({jobsInMonth.length} {jobsInMonth.length === 1 ? "item" : "items"})
                          </span>
                          <span className="rounded-lg border border-white/15 bg-[#111111] px-2.5 py-1 text-[11px] text-[#C4B5FD]">
                            {isOpen ? "Collapse" : "Expand"}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="mt-3.5 grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-4">
                            {jobsInMonth.map(renderCard)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedJob && (
                <div className="space-y-4 rounded-2xl border border-[#7C5CFF]/50 bg-[#141418] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                    <div>
                      <div className="text-base font-bold text-white">
                        {selectedJob.storyboard_json?.hook || `Run ${selectedJob.run_date}`}
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-400">
                        Schedule: <strong className="text-neutral-200">{selectedJob.run_date} · {postTime} ({userTimezone})</strong>{" "}
                        · Connected Accounts:{" "}
                        <strong className="text-neutral-200">
                          {connectedAccounts
                            .filter((a) =>
                              (selectedJob.target_account_ids && selectedJob.target_account_ids.length > 0
                                ? selectedJob.target_account_ids
                                : selectedAccountIds
                              ).includes(a.id)
                            )
                            .map((a) => `${a.platform}: ${a.account_name || a.account_id || a.id}`)
                            .join(", ") || "Default connected accounts"}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!["published", "posted"].includes(String(selectedJob.status || "").toLowerCase()) &&
                        !selectedSb.published_at && (
                          selectedJob.status === "paused" || Boolean(selectedSb.paused) ? (
                            <button
                              type="button"
                              disabled={pausingJobId === selectedJob.id}
                              onClick={() => handleResumeJob(selectedJob.id)}
                              className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              {pausingJobId === selectedJob.id ? "Resuming..." : "Resume Content"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={pausingJobId === selectedJob.id}
                              onClick={() => {
                                setPauseModalJobId(selectedJob.id);
                                setPauseFeedbackText("");
                              }}
                              className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                            >
                              Pause Content
                            </button>
                          )
                        )}

                      <button
                        type="button"
                        disabled={deletingJobId === selectedJob.id}
                        onClick={() => handleDeleteGeneratedJob(selectedJob.id)}
                        className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                      >
                        {deletingJobId === selectedJob.id ? "Deleting..." : "Delete Script"}
                      </button>

                      {selectedJob.status === "completed" &&
                                                !selectedSb.paused && (
                          <button
                            type="button"
                            disabled={stitchingJobId === selectedJob.id}
                            onClick={() => handleCombineClipsAndPublish(selectedJob)}
                            className="rounded-xl bg-[#7C5CFF] px-4 py-2 text-xs font-bold text-white hover:bg-[#6A48F5] disabled:opacity-50"
                          >
                            {stitchingJobId === selectedJob.id
                              ? "Combining & Publishing..."
                              : "Combine Clips & Publish"}
                          </button>
                        )}

                      <button
                        type="button"
                        onClick={() => setExpandedJobId(null)}
                        className="rounded-xl border border-white/20 bg-[#111111] px-3 py-2 text-xs font-semibold text-neutral-200 hover:text-white"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  {pauseModalJobId === selectedJob.id && (
                    <div className="space-y-3 rounded-xl border border-amber-400/40 bg-[#1B1710] p-3.5 text-xs">
                      <div className="font-bold text-amber-200">
                        Confirm Pause — Do you want to pause this specific content from posting?
                      </div>
                      <p className="text-neutral-300">
                        Any suggestion below is saved by our Production Manager and applied from the next generation onwards:
                      </p>
                      <textarea
                        rows={2}
                        value={pauseFeedbackText}
                        onChange={(e) => setPauseFeedbackText(e.target.value)}
                        placeholder="e.g., Make the hook punchier and keep visuals brighter on future posts..."
                        className={inputClass}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPauseModalJobId(null);
                            setPauseFeedbackText("");
                          }}
                          className="rounded-lg border border-white/20 px-3 py-1.5 text-neutral-200"
                        >
                          Keep Active
                        </button>
                        <button
                          type="button"
                          disabled={pausingJobId === selectedJob.id}
                          onClick={() => handleConfirmPauseJob(selectedJob.id)}
                          className="rounded-lg bg-amber-500 px-3.5 py-1.5 font-bold text-black hover:bg-amber-400 disabled:opacity-50"
                        >
                          {pausingJobId === selectedJob.id ? "Pausing..." : "Confirm Pause & Save Feedback"}
                        </button>
                      </div>
                    </div>
                  )}

                  {(selectedJob.final_video_url ||
                    typeof selectedSb.final_video_url === "string" ||
                    typeof selectedSb.image_url === "string") && (
                    <div className="overflow-hidden rounded-xl border border-white/15 bg-[#111111] p-3">
                      {String(selectedSb.content_format || contentFormat) === "image" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={
                            selectedJob.final_video_url ||
                            String(selectedSb.image_url || selectedSb.final_video_url || "")
                          }
                          alt="Final generated content"
                          className="max-h-80 rounded-lg object-contain"
                        />
                      ) : (
                        <video
                          src={
                            selectedJob.final_video_url ||
                            String(selectedSb.final_video_url || "")
                          }
                          controls
                          className="max-h-80 w-full rounded-lg bg-black"
                        />
                      )}
                    </div>
                  )}

                  {selectedJob.storyboard_json?.caption && (
                    <p className="rounded-lg border border-white/10 bg-[#111111] p-3 text-xs text-neutral-200">
                      {selectedJob.storyboard_json.caption}
                    </p>
                  )}

                  {selectedScenes.length > 0 && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {selectedScenes.map((scene, idx) => {
                        const isEditing =
                          editingJobId === selectedJob.id && editingSceneIndex === idx;
                        const clipKey = `${selectedJob.id}-${idx}`;
                        return (
                          <div
                            key={idx}
                            className="space-y-2 rounded-xl border border-white/15 bg-[#111111] p-3.5 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-white">
                                Clip {scene.sceneNumber ?? idx + 1} (
                                {scene.durationSeconds ?? 10}s)
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  isEditing
                                    ? setEditingJobId(null)
                                    : startEditingClip(selectedJob.id, idx, scene)
                                }
                                className="text-neutral-300 underline hover:text-white"
                              >
                                {isEditing ? "Cancel" : "Edit / Regenerate Clip"}
                              </button>
                            </div>

                            {isEditing ? (
                              <div className="space-y-2 pt-1">
                                <textarea
                                  rows={2}
                                  value={editVisualPrompt}
                                  onChange={(e) => setEditVisualPrompt(e.target.value)}
                                  placeholder="Visual prompt for this clip..."
                                  className={inputClass}
                                />
                                <textarea
                                  rows={2}
                                  value={editNarration}
                                  onChange={(e) => setEditNarration(e.target.value)}
                                  placeholder="Narration for this clip..."
                                  className={inputClass}
                                />
                                <button
                                  type="button"
                                  disabled={regeneratingClipKey === clipKey}
                                  onClick={() =>
                                    handleRegenerateSingleClip(
                                      selectedJob.id,
                                      idx,
                                      scene.durationSeconds || 10
                                    )
                                  }
                                  className="rounded-lg bg-[#7C5CFF] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#6A48F5] disabled:opacity-50"
                                >
                                  {regeneratingClipKey === clipKey
                                    ? "Regenerating Clip..."
                                    : "Regenerate Only This Clip (1 Credit)"}
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="text-neutral-300">
                                  <strong className="text-neutral-100">Visual:</strong>{" "}
                                  {scene.visualPrompt}
                                </div>
                                <div className="text-neutral-300">
                                  <strong className="text-neutral-100">Narration:</strong>{" "}
                                  {scene.narration}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </AppShell>
  );
}


















