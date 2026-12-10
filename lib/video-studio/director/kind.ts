/**
 * Business type from the idea, in any language. The word lists in the style library only know English,
 * so when they find nothing, one tiny model call reads the idea and names the type. Never throws.
 */
import { ALL_KINDS, type ContentKind } from "../style-library";

export type KindChat = (p: { system: string; user: string }) => Promise<string>;

export function buildKindPrompt(idea: string, businessName?: string): { system: string; user: string } {
  return {
    system: [
      "You classify a small business video idea. The idea can be in any language.",
      `Answer with exactly one word from this list, and nothing else: ${ALL_KINDS.join(", ")}.`,
      "Use general only when none of the others fits (for example a consultant, a coach of something else, a news or tips page).",
    ].join("\n"),
    user: `${businessName ? `Business: ${businessName}\n` : ""}Idea: ${idea.slice(0, 600)}`,
  };
}

export function parseKind(text: string): ContentKind {
  const word = (text.toLowerCase().match(/[a-z_]+/g) ?? []).find((w) => (ALL_KINDS as string[]).includes(w));
  return (word as ContentKind | undefined) ?? "general";
}

export function createKindClassifier(chat: KindChat): (idea: string, businessName?: string) => Promise<ContentKind> {
  return async (idea, businessName) => {
    try { return parseKind(await chat(buildKindPrompt(idea, businessName))); } catch { return "general"; }
  };
}
