/**
 * Writing systems the editor can draw. Latin fonts are bundled; the four below use Noto fonts that the
 * render machine installs (fonts-noto-core). Any other script (Chinese, Japanese, Thai...) is not drawn yet,
 * so text in it is left off the picture instead of showing empty boxes. Pure code.
 */
const SCRIPT_FONTS: Array<{ re: RegExp; font: string }> = [
  { re: /\p{Script=Malayalam}/u, font: "Noto Sans Malayalam" },
  { re: /\p{Script=Devanagari}/u, font: "Noto Sans Devanagari" },
  { re: /\p{Script=Tamil}/u, font: "Noto Sans Tamil" },
  { re: /\p{Script=Arabic}/u, font: "Noto Sans Arabic" },
];

/** The font family to use for this text, or null when it is plain Latin text. */
export function scriptFont(text: string): string | null {
  for (const s of SCRIPT_FONTS) if (s.re.test(text)) return s.font;
  return null;
}

/** True when the text has letters from a script we cannot draw yet. */
export function hasUnsupportedScript(text: string): boolean {
  for (const ch of text) {
    if (!/\p{L}/u.test(ch) || /\p{Script=Latin}/u.test(ch)) continue;
    if (!SCRIPT_FONTS.some((s) => s.re.test(ch))) return true;
  }
  return false;
}

/** ASS override that switches to the right font for this text ("" for Latin text). */
export const fontTag = (text: string): string => {
  const f = scriptFont(text);
  return f ? `\\fn${f}` : "";
};
