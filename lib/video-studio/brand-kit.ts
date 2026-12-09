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
  /** The outside of the place, if the kit has one. */
  place: BrandAsset | null;
  /** A photo inside the place (counter, kitchen, seating), if the kit has one. */
  inside: BrandAsset | null;
}

/**
 * One featured dish or product, one outside photo and one inside photo per video, each the
 * least used so far. Same input always gives the same answer, so a retry never changes the video.
 */
export function chooseAssetsForVideo(assets: BrandAsset[]): VideoAssets {
  return {
    feature: pickLeastUsed(assets, ["dish", "product"]),
    place: pickLeastUsed(assets, ["exterior"]),
    inside: pickLeastUsed(assets, ["interior"]),
  };
}

/** The chosen photos in the order the script writer sees them (index 0, 1, 2). */
export function orderedAssets(v: VideoAssets): BrandAsset[] {
  return [v.feature, v.place, v.inside].filter((a): a is BrandAsset => a !== null);
}

/** Prompt lines that tell the script writer what each photo shows, using the user's exact labels. */
export function assetBrief(v: VideoAssets): string {
  return orderedAssets(v)
    .map((a, i) => {
      const what = a.kind === "dish" || a.kind === "product" ? `Featured ${a.kind}` : a.kind === "interior" ? "Inside the place" : "Outside of the place";
      return `Photo ${i}: ${what}${a.label ? `: ${a.label}` : ""} (use referenceIndex ${i}).`;
    })
    .join("\n");
}

/**
 * Extra real photos for quick cutaways: the least-used photos not already chosen as the feature
 * or place shot, up to `max`. Rotates fairly like the main picks.
 */
export function pickCutaways(assets: BrandAsset[], excludeIds: string[], max = 4): BrandAsset[] {
  const pool = assets.filter((a) => !excludeIds.includes(a.id) && a.kind !== "logo");
  return [...pool].sort(byFairness).slice(0, Math.max(0, max));
}
