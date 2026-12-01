export type SoundDialogueMode = "dialogue_and_sound" | "sound_only" | "off";

export interface FourSectionDraft {
  category: "business" | "cartoon" | "custom";
  customCategoryName: string;
  seriesName: string;
  audienceAndTone: string;
  coreTopic: string;
  additionalRequirements: string;
  soundDialogueMode: SoundDialogueMode;
}

export const DEFAULT_FOUR_SECTION_DRAFT: FourSectionDraft = {
  category: "business",
  customCategoryName: "",
  seriesName: "",
  audienceAndTone: "",
  coreTopic: "",
  additionalRequirements: "",
  soundDialogueMode: "dialogue_and_sound",
};

const STORAGE_PREFIX = "postoll:auto_posting_draft:v1:";

export function getDraftStorageKey(userId?: string | null): string {
  return `${STORAGE_PREFIX}${userId || "guest"}`;
}

export function loadSavedDraft(userId?: string | null): FourSectionDraft {
  if (typeof window === "undefined") return { ...DEFAULT_FOUR_SECTION_DRAFT };
  try {
    const raw = window.localStorage.getItem(getDraftStorageKey(userId));
    if (!raw) return { ...DEFAULT_FOUR_SECTION_DRAFT };
    const parsed = JSON.parse(raw) as Partial<FourSectionDraft>;
    return {
      category:
        parsed.category === "cartoon" || parsed.category === "custom"
          ? parsed.category
          : "business",
      customCategoryName:
        typeof parsed.customCategoryName === "string" ? parsed.customCategoryName : "",
      seriesName: typeof parsed.seriesName === "string" ? parsed.seriesName : "",
      audienceAndTone:
        typeof parsed.audienceAndTone === "string" ? parsed.audienceAndTone : "",
      coreTopic: typeof parsed.coreTopic === "string" ? parsed.coreTopic : "",
      additionalRequirements:
        typeof parsed.additionalRequirements === "string"
          ? parsed.additionalRequirements
          : "",
      soundDialogueMode:
        parsed.soundDialogueMode === "sound_only" || parsed.soundDialogueMode === "off"
          ? parsed.soundDialogueMode
          : "dialogue_and_sound",
    };
  } catch {
    return { ...DEFAULT_FOUR_SECTION_DRAFT };
  }
}

export function saveDraftToStorage(
  draft: FourSectionDraft,
  userId?: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getDraftStorageKey(userId), JSON.stringify(draft));
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

export function clearSavedDraft(userId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(getDraftStorageKey(userId));
  } catch {
    // Ignore errors
  }
}
