/**
 * Pulls the platform's own post/media id out of whatever a publisher returned.
 * Each publisher returns a different shape, so this is the single place that knows them.
 * Returns null when the id is absent (never throws).
 */
export function extractExternalPostId(platform: string, result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const r = result as Record<string, unknown>;
  const pub =
    r.publication && typeof r.publication === "object"
      ? (r.publication as Record<string, unknown>)
      : {};
  const pick = (v: unknown): string | null =>
    typeof v === "string" && v.trim() ? v.trim() : null;

  switch ((platform || "").trim().toLowerCase()) {
    case "facebook":
      return pick(r.postId);
    case "instagram":
      return pick(pub.media_id);
    case "linkedin":
      return pick(pub.post_urn);
    case "youtube":
      return pick(pub.video_id);
    case "tiktok":
      return pick(r.publishId);
    default:
      return null;
  }
}
