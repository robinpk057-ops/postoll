"use client";

import React from "react";

export function ReconnectAccountBanner(props: {
  accounts: Array<{ id: string; platform: string; account_name?: string | null; needs_reauth?: boolean | null }>;
  onReconnect?: (accountId: string, platform: string) => void;
}) {
  const flagged = props.accounts.filter((a) => Boolean(a.needs_reauth));
  if (flagged.length === 0) return null;

  return (
    <div role="alert" className="rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="font-medium">Action required: Reconnect disconnected social accounts</p>
      <ul className="mt-1 list-disc pl-5">
        {flagged.map((acc) => (
          <li key={acc.id}>
            <span>{acc.platform}: {acc.account_name || acc.id}</span>
            {props.onReconnect && (
              <button
                type="button"
                className="ml-2 underline font-medium"
                onClick={() => props.onReconnect?.(acc.id, acc.platform)}
              >
                Reconnect
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}