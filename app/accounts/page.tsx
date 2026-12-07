"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AppShell from "../AppShell";
import { createClient } from "@/lib/supabase/client";
import { getPlanConfig, PlanTier } from "@/lib/plans";

type PlatformId =
  | "instagram"
  | "facebook"
  | "youtube"
  | "linkedin"
  | "x"
  | "tiktok";

type Platform = {
  id: PlatformId;
  name: string;
  description: string;
  accentGradient: string;
  badgeText: string;
};

type ConnectedAccount = {
  id: string;
  platform: PlatformId;
  account_name: string;
  account_id: string;
  connected: boolean;
};

type WorkflowOption = {
  id: string;
  name: string;
  active: boolean;
};

type WorkflowAccountLink = {
  workflow_id: string;
  platform: string;
  account_id: string;
};

const platforms: Platform[] = [
  {
    id: "instagram",
    name: "Instagram",
    description:
      "Publish posts and Reels directly to your Instagram account.",
    accentGradient: "from-[#F58529] via-[#DD2A7B] to-[#8134AF]",
    badgeText: "Reels & Posts",
  },
  {
    id: "facebook",
    name: "Facebook",
    description:
      "Publish posts and videos to your Facebook Page.",
    accentGradient: "from-[#1877F2] to-[#0C52B5]",
    badgeText: "Pages & Video",
  },
  {
    id: "youtube",
    name: "YouTube",
    description:
      "Publish videos and Shorts directly to your YouTube channel.",
    accentGradient: "from-[#FF0000] to-[#B91C1C]",
    badgeText: "Shorts & Video",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    description:
      "Publish professional content to your LinkedIn profile or Page.",
    accentGradient: "from-[#0A66C2] to-[#004182]",
    badgeText: "Profile & Page",
  },
  {
    id: "x",
    name: "X",
    description:
      "Publish text, images and supported media to X.",
    accentGradient: "from-[#27272A] to-[#09090B]",
    badgeText: "Posts & Media",
  },
  {
    id: "tiktok",
    name: "TikTok",
    description:
      "Publish short-form videos directly to your TikTok account.",
    accentGradient: "from-[#00F2FE] via-[#111827] to-[#FE2C55]",
    badgeText: "Short Video",
  },
];

function formatConnectionError(code: string): string {
  switch (code) {
    case "upgrade_required_for_second_workflow":
      return "Your current plan supports 1 workflow. Upgrade to Scheduler Pro or Growth to connect accounts to a 2nd workflow.";
    case "channel_already_used_in_other_workflow":
      return "This social channel is already linked to another workflow. Disconnect it there first or connect a different channel.";
    case "channel_already_connected_to_another_user":
      return "This social media channel is already connected to another Postoll account.";
    default:
      return `Connection error: ${code.replace(/_/g, " ")}`;
  }
}

function BrandIcon({ platformId }: { platformId: PlatformId }) {
  switch (platformId) {
    case "instagram":
      return (
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "facebook":
      return (
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="currentColor">
          <path d="M13.5 21v-8.2h2.8l.4-3.2h-3.2V7.5c0-.9.3-1.6 1.6-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.1 1.5-4.1 4.2v2.4H7.6v3.2h2.8V21h3.1z" />
        </svg>
      );
    case "youtube":
      return (
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="currentColor">
          <path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5a2.7 2.7 0 0 0-1.9 1.9A28.4 28.4 0 0 0 2 12a28.4 28.4 0 0 0 .4 4.8 2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9A28.4 28.4 0 0 0 22 12a28.4 28.4 0 0 0-.4-4.8zM10 15.2V8.8l5.5 3.2-5.5 3.2z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="currentColor">
          <path d="M6.9 8.5H3.8V19h3.1V8.5zM5.3 4a1.8 1.8 0 1 0 0 3.6A1.8 1.8 0 0 0 5.3 4zM20.2 12.9c0-2.8-1.5-4.3-3.8-4.3-1.7 0-2.5.9-2.9 1.6V8.5h-3V19h3.1v-5.5c0-1.5.3-2.9 2.1-2.9s1.8 1.6 1.8 3V19h3v-6.1z" />
        </svg>
      );
    case "x":
      return (
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-white" fill="currentColor">
          <path d="M18.2 3h3.1l-6.8 7.8L22.5 21h-6.3l-4.9-6.4L5.7 21H2.6l7.3-8.4L2 3h6.4l4.4 5.8L18.2 3zm-1.1 16.1h1.7L7.5 4.8H5.7l11.4 14.3z" />
        </svg>
      );
    case "tiktok":
      return (
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-white" fill="currentColor">
          <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" />
        </svg>
      );
  }
}

function AccountsSkeleton() {
  return (
    <div className="mx-auto w-full px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div
        className="mb-8 h-40 animate-pulse rounded-3xl border"
        style={{ background: "var(--card)", borderColor: "var(--border)" }}
      />
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-44 animate-pulse rounded-2xl border"
            style={{ background: "var(--card)", borderColor: "var(--border)" }}
          />
        ))}
      </div>
    </div>
  );
}

function AccountsContent() {
  const supabase = createClient();
  const searchParams = useSearchParams();

  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowOption[]>([]);
  const [workflowLinks, setWorkflowLinks] = useState<WorkflowAccountLink[]>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>("");
  const [planTier, setPlanTier] = useState<string>("scheduler");

  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<PlatformId | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const connectedParam = searchParams.get("connected");
    const instagramParam = searchParams.get("instagram");
    const errorParam = searchParams.get("error");
    const messageParam = searchParams.get("message");
    const workflowParam = searchParams.get("workflowId");

    if (workflowParam) {
      setSelectedWorkflowId(workflowParam);
    }

    if (connectedParam) {
      setMessage(`Successfully connected ${connectedParam} account!`);
    } else if (instagramParam === "connected") {
      setMessage(messageParam || "Instagram connected successfully.");
    }

    if (errorParam) {
      setError(formatConnectionError(errorParam));
    } else if (messageParam && instagramParam === "error") {
      setError(messageParam);
    }

    loadAccountsAndWorkflows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  async function loadAccountsAndWorkflows() {
    try {
      setLoading(true);
      setError("");

      const [accRes, userRes] = await Promise.all([
        fetch("/api/accounts", { method: "GET", cache: "no-store" }),
        supabase.auth.getUser(),
      ]);

      const accData = await accRes.json();
      if (!accRes.ok) {
        throw new Error(accData.error || "Unable to load connected accounts.");
      }
      setAccounts(accData.accounts || []);

      const user = userRes.data?.user;
      if (user) {
        const [profileRes, wfRes] = await Promise.all([
          supabase
            .from("profiles")
            .select("plan_tier")
            .eq("id", user.id)
            .maybeSingle(),
          supabase
            .from("workflows")
            .select("id, name, active")
            .eq("user_id", user.id)
            .order("created_at", { ascending: true }),
        ]);

        if (profileRes.data?.plan_tier) {
          setPlanTier(profileRes.data.plan_tier);
        }

        const wfList = (wfRes.data || []) as WorkflowOption[];
        setWorkflows(wfList);

        if (wfList.length > 0) {
          setSelectedWorkflowId((prev) =>
            prev && wfList.some((w) => w.id === prev) ? prev : wfList[0].id
          );

          const { data: linksData } = await supabase
            .from("workflow_accounts")
            .select("workflow_id, platform, account_id")
            .in(
              "workflow_id",
              wfList.map((w) => w.id)
            );

          setWorkflowLinks((linksData || []) as WorkflowAccountLink[]);
        }
      }
    } catch (err) {
      console.error("Load accounts error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load connected accounts."
      );
    } finally {
      setLoading(false);
    }
  }

  async function startOAuthConnect(
    platformId: Exclude<PlatformId, "x">,
    endpoint: string,
    defaultErr: string
  ) {
    try {
      setConnecting(platformId);
      setError("");
      setMessage("");

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: selectedWorkflowId || undefined,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || defaultErr);
      }

      if (!data.authorizationUrl) {
        throw new Error("Authorization URL was not returned.");
      }

      window.location.href = data.authorizationUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : defaultErr);
      setConnecting(null);
    }
  }

  function handleConnect(platformId: PlatformId) {
    if (platformId === "instagram") {
      return startOAuthConnect(
        "instagram",
        "/api/accounts/instagram/connect",
        "Unable to connect Instagram."
      );
    }
    if (platformId === "facebook") {
      return startOAuthConnect(
        "facebook",
        "/api/accounts/facebook/connect",
        "Facebook connect failed."
      );
    }
    if (platformId === "youtube") {
      return startOAuthConnect(
        "youtube",
        "/api/accounts/youtube/connect",
        "YouTube connect failed."
      );
    }
    if (platformId === "linkedin") {
      return startOAuthConnect(
        "linkedin",
        "/api/accounts/linkedin/connect",
        "LinkedIn connect failed."
      );
    }
    if (platformId === "tiktok") {
      return startOAuthConnect(
        "tiktok",
        "/api/accounts/tiktok/connect",
        "TikTok connect failed."
      );
    }

    setError(`${platformId} connection is not implemented yet.`);
    setMessage("");
  }

  async function handleDisconnect(account: ConnectedAccount) {
    try {
      setDisconnecting(account.id);
      setError("");
      setMessage("");

      const response = await fetch("/api/accounts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: account.id }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to disconnect account.");
      }

      setMessage(`${account.account_name} has been disconnected.`);
      await loadAccountsAndWorkflows();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to disconnect account."
      );
    } finally {
      setDisconnecting(null);
    }
  }

  function getAccountForWorkflow(platformId: PlatformId): ConnectedAccount | undefined {
    if (selectedWorkflowId) {
      const link = workflowLinks.find(
        (l) => l.workflow_id === selectedWorkflowId && l.platform === platformId
      );
      if (link) {
        return accounts.find((acc) => acc.id === link.account_id);
      }
    }
    return accounts.find((account) => account.platform === platformId);
  }

  if (!mounted) {
    return <AccountsSkeleton />;
  }

  function workflowsUsing(account: ConnectedAccount): string[] {
    const ids = new Set(
      workflowLinks
        .filter((l) => l.account_id === account.id)
        .map((l) => l.workflow_id)
    );
    return workflows.filter((w) => ids.has(w.id)).map((w) => w.name);
  }

  const plan = getPlanConfig(planTier as PlanTier);
  const connectedCount = accounts.filter((acc) => acc.connected).length;
  const reconnectCount = accounts.filter((acc) => acc.connected === false).length;

  return (
    <AppShell>
      <div className="mx-auto w-full px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        <div
          className="mb-8 rounded-3xl border p-6 sm:p-8"
          style={{
            background:
              "linear-gradient(135deg, rgba(124,92,255,0.16) 0%, var(--card) 55%, rgba(16,185,129,0.12) 100%)",
            borderColor: "var(--border)",
          }}
        >
          <p className="text-xs font-bold uppercase tracking-widest text-[#C4B5FD]">
            ✦ Postoll Connected Channels
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
            Social Accounts
          </h1>
          <p
            className="mt-2 max-w-2xl text-sm leading-6"
            style={{ color: "var(--muted)" }}
          >
            Connect social channels per brand workflow. Each social account can
            only be linked once across Postoll.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-4 py-1.5 text-xs font-bold text-emerald-300">
              {loading
                ? "Checking connections..."
                : `${connectedCount} of ${platforms.length - 1} channels connected · ${plan.name} (up to ${plan.maxWorkflows} ${plan.maxWorkflows === 1 ? "workflow" : "workflows"})`}
            </span>

            {!loading && reconnectCount > 0 && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-4 py-1.5 text-xs font-bold text-amber-300">
                {reconnectCount} need{reconnectCount === 1 ? "s" : ""} reconnecting
              </span>
            )}

            {workflows.length > 0 && (
              <label className="flex items-center gap-2 text-xs font-semibold">
                <span style={{ color: "var(--muted)" }}>Target Workflow:</span>
                <select
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="rounded-xl border bg-black/30 px-3 py-1.5 text-xs font-bold text-white"
                  style={{ borderColor: "var(--border)" }}
                >
                  {workflows.map((wf, idx) => (
                    <option key={wf.id} value={wf.id} className="bg-neutral-900">
                      Workflow {idx + 1}: {wf.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        {message && (
          <div
            className="mb-6 rounded-2xl border p-4 text-sm"
            style={{
              borderColor: "rgba(34,197,94,.35)",
              background: "rgba(34,197,94,.08)",
              color: "#4ade80",
            }}
          >
            {message}
          </div>
        )}

        {error && (
          <div
            className="mb-6 rounded-2xl border p-4 text-sm"
            style={{
              borderColor: "rgba(239,68,68,.35)",
              background: "rgba(239,68,68,.08)",
              color: "#f87171",
            }}
          >
            {error}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {platforms.map((platform) => {
            const account = getAccountForWorkflow(platform.id);
            const hasAccount = Boolean(account);
            const needsReconnect = hasAccount && account?.connected === false;
            const isConnected = hasAccount && !needsReconnect;
            const isConnecting = connecting === platform.id;
            const isDisconnecting = disconnecting === account?.id;

            return (
              <div
                key={platform.id}
                className="flex flex-col justify-between rounded-2xl border p-6 transition hover:-translate-y-0.5"
                style={{
                  background: "var(--card)",
                  borderColor: needsReconnect
                    ? "rgba(245,158,11,.5)"
                    : isConnected
                      ? "rgba(34,197,94,.4)"
                      : "var(--border)",
                }}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${platform.accentGradient} shadow-md`}
                  >
                    <BrandIcon platformId={platform.id} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold">{platform.name}</h2>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-semibold text-neutral-300">
                        {platform.badgeText}
                      </span>
                      {isConnected && (
                        <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-300">
                          Connected
                        </span>
                      )}
                      {needsReconnect && (
                        <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                          Reconnect needed
                        </span>
                      )}
                    </div>

                    <p
                      className="mt-1.5 text-sm leading-6"
                      style={{ color: "var(--muted)" }}
                    >
                      {platform.description}
                    </p>

                    {hasAccount && account && (
                      <div className="mt-3 rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5">
                        <p className="text-sm font-bold text-white">
                          {account.account_name}
                        </p>
                        <p
                          className="mt-0.5 text-xs"
                          style={{ color: "var(--muted)" }}
                        >
                          Account ID: {account.account_id}
                        </p>
                        {workflowsUsing(account).length > 0 && (
                          <p
                            className="mt-1 text-xs"
                            style={{ color: "var(--muted)" }}
                          >
                            Used by: {workflowsUsing(account).join(", ")}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex flex-col items-stretch gap-2 sm:items-end">
                  {platform.id === "x" ? (
                    <button
                      type="button"
                      disabled
                      className="w-full cursor-not-allowed rounded-xl border px-5 py-2.5 text-sm font-semibold opacity-60 sm:w-auto"
                      style={{ borderColor: "var(--border)" }}
                    >
                      Coming soon
                    </button>
                  ) : hasAccount && account ? (
                    confirmingId === account.id ? (
                      <div
                        className="w-full rounded-xl border p-3 text-sm sm:max-w-xs"
                        style={{
                          borderColor: "rgba(244,63,94,.35)",
                          background: "rgba(244,63,94,.08)",
                        }}
                      >
                        <p className="font-semibold text-rose-200">
                          Disconnect {account.account_name}?
                        </p>
                        <p
                          className="mt-1 text-xs leading-5"
                          style={{ color: "var(--muted)" }}
                        >
                          {workflowsUsing(account).length > 0
                            ? `Posts will stop going to this account from: ${workflowsUsing(account).join(", ")}.`
                            : "No workflow is using this account."}
                        </p>
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmingId(null);
                              handleDisconnect(account);
                            }}
                            disabled={Boolean(disconnecting)}
                            className="flex-1 rounded-lg bg-rose-500 px-3 py-2 text-xs font-bold text-white transition hover:bg-rose-400 disabled:opacity-50"
                          >
                            Yes, disconnect
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingId(null)}
                            className="flex-1 rounded-lg border px-3 py-2 text-xs font-semibold"
                            style={{ borderColor: "var(--border)" }}
                          >
                            Keep
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {needsReconnect && (
                          <>
                            <p
                              className="text-xs leading-5 text-amber-200 sm:max-w-xs sm:text-right"
                              role="status"
                            >
                              Your {platform.name} login expired or was revoked.
                              Reconnect to keep posting. Your queued posts are safe.
                            </p>
                            <button
                              type="button"
                              onClick={() => handleConnect(platform.id)}
                              disabled={Boolean(connecting)}
                              className="w-full rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#6A48F5] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                            >
                              {isConnecting ? "Connecting..." : `Reconnect ${platform.name}`}
                            </button>
                          </>
                        )}
                      <button
                        type="button"
                        onClick={() => setConfirmingId(account.id)}
                        disabled={Boolean(disconnecting)}
                        className="w-full rounded-xl border px-5 py-2.5 text-sm font-semibold transition hover:bg-rose-500/10 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                        style={{ borderColor: "var(--border)" }}
                      >
                        {isDisconnecting ? "Disconnecting..." : "Disconnect"}
                      </button>
                      </>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleConnect(platform.id)}
                      disabled={Boolean(connecting)}
                      className="w-full rounded-xl bg-[#7C5CFF] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#6A48F5] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                    >
                      {isConnecting ? "Connecting..." : "Connect"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}

export default function AccountsPage() {
  return (
    <Suspense fallback={null}>
      <AccountsContent />
    </Suspense>
  );
}
