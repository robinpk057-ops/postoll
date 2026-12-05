/**
 * Splits the text a user typed (or that "Generate caption & hashtags" produced)
 * into a caption, a short title and a de-duplicated hashtag list, so uploaded
 * content is saved with the fields every publisher reads.
 */
export type ParsedCaption = {
  caption: string | null;
  title: string | null;
  hashtags: string[];
};

const HASHTAG_PATTERN = /#[\p{L}\p{M}\p{N}_]+/gu;
const MAX_TITLE_LENGTH = 90;
const MAX_HASHTAGS = 30;

export function parseCaptionFromDescription(
  description: string | null | undefined
): ParsedCaption {
  const text = typeof description === "string" ? description.trim() : "";
  if (!text) {
    return { caption: null, title: null, hashtags: [] };
  }

  const seen = new Set<string>();
  const hashtags: string[] = [];
  for (const match of text.match(HASHTAG_PATTERN) ?? []) {
    const key = match.toLowerCase();
    if (!seen.has(key) && hashtags.length < MAX_HASHTAGS) {
      seen.add(key);
      hashtags.push(match);
    }
  }

  const caption = text
    .replace(HASHTAG_PATTERN, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  // If the user typed only hashtags, keep them as the caption instead of saving nothing.
  const finalCaption = caption || text;
  const firstLine = finalCaption.split("\n")[0].trim();
  const title = firstLine.slice(0, MAX_TITLE_LENGTH) || null;

  return { caption: finalCaption, title, hashtags };
}
