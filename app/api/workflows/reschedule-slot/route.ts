// Auth type: (a) user session via supabase.auth.getUser
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const rescheduleSlotSchema = z
  .object({
    slotId: z.string().trim().min(1).max(128),
    postTime: z.string().trim().min(1).max(16),
    applyImmediately: z.boolean().optional(),
  })
  .strict();

function getZonedDateString(now: Date, timeZone: string, addDays = 0): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const baseStr = formatter.format(now);
  const [y, m, d] = baseStr.split("-").map(Number);
  const targetUtc = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + addDays));
  return targetUtc.toISOString().slice(0, 10);
}

function normalizeTimeInput(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] || "0");
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
    return null;
  }
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(
    ss
  ).padStart(2, "0")}`;
}

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`workflows-reschedule-slot:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = rescheduleSlotSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid slotId and postTime (HH:MM) are required." },
        { status: 400 }
      );
    }

    const slotId = parsed.data.slotId;
    const nextPostTime = normalizeTimeInput(parsed.data.postTime);
    const applyImmediately = Boolean(parsed.data.applyImmediately);

    if (!nextPostTime) {
      return NextResponse.json(
        { error: "Valid slotId and postTime (HH:MM) are required." },
        { status: 400 }
      );
    }

    const { data: slot, error: slotErr } = await supabase
      .from("workflow_schedule_slots")
      .select("id, workflow_id, user_id, post_time")
      .eq("id", slotId)
      .maybeSingle();

    if (slotErr) {
      console.error("reschedule-slot fetch error:", slotErr);
      return NextResponse.json({ error: "Failed to load schedule slot." }, { status: 500 });
    }
    if (!slot) {
      return NextResponse.json(
        { error: "Schedule slot not found." },
        { status: 404 }
      );
    }
    if (slot.user_id && slot.user_id !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: workflow } = await supabase
      .from("workflows")
      .select("id, user_id")
      .eq("id", slot.workflow_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (!workflow) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: settings } = await supabase
      .from("workflow_settings")
      .select("timezone")
      .eq("workflow_id", slot.workflow_id)
      .maybeSingle();

    const tz = settings?.timezone || "UTC";
    const now = new Date();
    const effectiveFromDate = applyImmediately
      ? getZonedDateString(now, tz, 0)
      : getZonedDateString(now, tz, 1);

    const updatePayload = applyImmediately
      ? {
          post_time: nextPostTime,
          pending_post_time: null,
          effective_from_date: effectiveFromDate,
          updated_at: now.toISOString(),
        }
      : {
          pending_post_time: nextPostTime,
          effective_from_date: effectiveFromDate,
          updated_at: now.toISOString(),
        };

    const { data: updated, error: updateErr } = await supabase
      .from("workflow_schedule_slots")
      .update(updatePayload)
      .eq("id", slotId)
      .eq("workflow_id", workflow.id)
      .select("id, post_time, pending_post_time, effective_from_date")
      .single();

    if (updateErr || !updated) {
      console.error("reschedule-slot update error:", updateErr);
      return NextResponse.json(
        { error: "Failed to update schedule time." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      slot: updated,
      timezone: tz,
      message: applyImmediately
        ? `Schedule updated to ${nextPostTime.slice(0, 5)} (${tz}) starting ${effectiveFromDate}.`
        : `New schedule (${nextPostTime.slice(
            0,
            5
          )} in ${tz}) will happen from ${effectiveFromDate} onwards. Today's post will still run at ${String(
            slot.post_time
          ).slice(0, 5)}.`,
    });
  } catch (err) {
    console.error("reschedule-slot unexpected error:", err);
    return NextResponse.json(
      { error: "Unexpected error" },
      { status: 500 }
    );
  }
}