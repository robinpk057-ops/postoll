/**
 * Locked facts: details the user typed (brand name, address, phone, offer, dish names).
 * They are shown exactly as typed, only through the editor, never written by an AI.
 * This module is pure: no AI, no network.
 */
export type FactKind = "name" | "address" | "phone" | "price" | "offer" | "dish" | "other";

export interface LockedFact {
  kind: FactKind;
  /** Exactly as the user typed it (trimmed only). */
  value: string;
}

export interface FactIssue {
  fact: string;
  found: string;
  reason: "near_miss" | "digits_changed";
}

export function lockFacts(input: Array<{ kind: FactKind; value: string }>): LockedFact[] {
  const out: LockedFact[] = [];
  for (const f of input) {
    const value = (f.value ?? "").replace(/\s+/g, " ").trim();
    if (value) out.push({ kind: f.kind, value });
  }
  return out;
}

function lev(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const strip = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Looks for text that almost matches a locked fact but is not exactly it
 * (a typo, a changed letter, a changed digit). Exact matches and unrelated text pass.
 */
export function checkTextAgainstFacts(text: string, facts: LockedFact[]): FactIssue[] {
  const issues: FactIssue[] = [];
  const toks = words(text).map(strip).filter(Boolean);
  for (const fact of facts) {
    const fw = words(fact.value).map(strip).filter(Boolean);
    if (!fw.length) continue;

    if (fact.kind === "phone" || fact.kind === "price") {
      const digits = fact.value.replace(/\D/g, "");
      if (digits.length < 4) continue;
      // Any digit run in the text that shares a long prefix/suffix with the fact but differs.
      for (const m of text.matchAll(/[+\d][\d\s().-]{3,}\d/g)) {
        const d = m[0].replace(/\D/g, "");
        if (d === digits) continue;
        if (d.length >= 4 && lev(d, digits) <= 2 && Math.abs(d.length - digits.length) <= 2) {
          issues.push({ fact: fact.value, found: m[0].trim(), reason: "digits_changed" });
        }
      }
      continue;
    }
    // Slide a window of the same word count over the text and flag near misses.
    for (let i = 0; i + fw.length <= toks.length; i++) {
      const win = toks.slice(i, i + fw.length).join(" ");
      const target = fw.join(" ");
      if (win === target) continue;
      const d = lev(win.toLowerCase(), target.toLowerCase());
      const limit = target.length >= 12 ? 3 : target.length >= 6 ? 2 : 1;
      // Case-only differences also count: the brand must keep its exact capitals.
      // Every word must itself be close: "burger in" is ordinary text, not a typo of "Burger King".
      const tw = target.split(" "), ww = win.split(" ");
      const wordsClose = tw.every((t, k) =>
        lev(ww[k].toLowerCase(), t.toLowerCase()) <= Math.max(1, Math.floor(t.length / 3)));
      if (d <= limit && (d > 0 || win !== target) && wordsClose) {
        issues.push({ fact: fact.value, found: win, reason: "near_miss" });
      }
    }
  }
  return issues;
}

/** Text that will be drawn on screen (end card etc.) is built only from the locked values. */
export function endCardLines(facts: LockedFact[]): string[] {
  const pick = (k: FactKind) => facts.filter((f) => f.kind === k).map((f) => f.value);
  return [...pick("name"), ...pick("address"), ...pick("phone"), ...pick("offer")];
}
