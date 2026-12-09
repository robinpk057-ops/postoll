/**
 * Brand kit logic (pure). Picks which of the user's real photos a video uses, so a
 * restaurant shows a different dish each day and the place stays consistent.
 */
export type AssetKind = "exterior" | "interior" | "dish" | "product" | "logo" | "other";

export interface BrandAsset {
  id: string;
  kind: AssetKind;
  /** Dish or product name, exactly as the user typed it. */
  label: string | null;
  url: string;
  times_used: number;
  last_used_at: string | null;
}

/** Least used first, then the one used longest ago (never used counts as longest), then by id for a stable order. */
function byFairness(a: BrandAsset, b: BrandAsset): number {
  if (a.times_used !== b.times_used) return a.times_used - b.times_used;
  const at = a.last_used_at ? Date.parse(a.last_used_at) : 0;
  const bt = b.last_used_at ? Date.parse(b.last_used_at) : 0;
  if (at !== bt) return at - bt;
  return a.id < b.id ? -1 : 1;
}

export function pickLeastUsed(assets: BrandAsset[], kinds: AssetKind[]): BrandAsset | null {
  const pool = assets.filter((a) => kinds.includes(a.kind));
  return pool.length ? [...pool].sort(byFairness)[0] : null;
}

export interface VideoAssets {
  /** The featured dish or product for this video, if the kit has any. */
  feature: BrandAsset | null;
  /** The place shot (exterior or interior), if the kit has any. */
  place: BrandAsset | null;
}

/**
 * One featured dish or product (rotating) plus one place shot (rotating) per video.
 * Same input always gives the same answer, so a retry never changes the video.
 */
export function chooseAssetsForVideo(assets: BrandAsset[]): VideoAssets {
  return {
    feature: pickLeastUsed(assets, ["dish", "product"]),
    place: pickLeastUsed(assets, ["exterior", "interior"]),
  };
}

/** Prompt lines that tell the script writer what is available, using the user's exact labels. */
export function assetBrief(v: VideoAssets): string {
  const lines: string[] = [];
  if (v.feature) lines.push(`Featured ${v.feature.kind}: ${v.feature.label ?? "(unnamed)"} (use real photo index 0).`);
  if (v.place) lines.push(`Place shot: ${v.place.kind} of the business (use real photo index ${v.feature ? 1 : 0}).`);
  return lines.join("\n");
}

/**
 * Extra real photos for quick cutaways: the least-used photos not already chosen as the feature
 * or place shot, up to `max`. Rotates fairly like the main picks.
 */
export function pickCutaways(assets: BrandAsset[], excludeIds: string[], max = 4): BrandAsset[] {
  const pool = assets.filter((a) => !excludeIds.includes(a.id) && a.kind !== "logo");
  return [...pool].sort(byFairness).slice(0, Math.max(0, max));
}
