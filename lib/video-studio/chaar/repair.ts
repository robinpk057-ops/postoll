// Chaar: the repair ladder. Cheapest fix first, with a hard spending cap.
// Order: edit fix -> retry only that part (once) -> cover it with motion graphics.
// If even that is not possible, the whole video is replaced by a motion-only version.

export type RepairStep = "edit_fix" | "retry_part" | "motion_cover";
export type RepairChoice = RepairStep | "motion_only_copy";

/** Repair spend may never exceed this share of the video's budget. */
export const REPAIR_BUDGET_SHARE = 0.15;

export type RepairState = {
  /** Steps already tried on this part, in order. */
  tried: RepairStep[];
  /** Repair money spent on the whole video so far (cents). */
  spentCents: number;
  /** Whole-video budget (cents). */
  videoBudgetCents: number;
  /** What a retry of this part would cost (cents). */
  retryCostCents: number;
  /** True when this part has a ready fallback motion card. */
  hasFallbackCard: boolean;
  /** True when a simple edit (zoom, transition, overlay) could plausibly fix this fail. */
  editCanFix: boolean;
};

const ORDER: RepairStep[] = ["edit_fix", "retry_part", "motion_cover"];

export function repairCapCents(videoBudgetCents: number): number {
  return Math.floor(videoBudgetCents * REPAIR_BUDGET_SHARE);
}

export function nextRepair(state: RepairState): RepairChoice {
  const cap = repairCapCents(state.videoBudgetCents);
  for (const step of ORDER) {
    if (state.tried.includes(step)) continue;
    if (step === "edit_fix" && !state.editCanFix) continue;
    if (step === "retry_part" && state.spentCents + state.retryCostCents > cap) continue;
    if (step === "motion_cover" && !state.hasFallbackCard) continue;
    return step;
  }
  return "motion_only_copy";
}
