import { describe, expect, it } from "vitest";
import { fontTag, hasUnsupportedScript, scriptFont } from "../lib/video-studio/scripts";
import { buildAss, buildEndCardAss, type EditPlan } from "../lib/video-studio/edit-plan";
import { buildKindPrompt, createKindClassifier, parseKind } from "../lib/video-studio/director/kind";

describe("scripts and fonts", () => {
  it("picks the right font family for each supported script and none for Latin", () => {
    expect(scriptFont("ഇന്ന് തന്നെ")).toBe("Noto Sans Malayalam");
    expect(scriptFont("पहली बार")).toBe("Noto Sans Devanagari");
    expect(scriptFont("சம்பளம்")).toBe("Noto Sans Tamil");
    expect(scriptFont("القهوة الطازجة")).toBe("Noto Sans Arabic");
    expect(scriptFont("Fresh coffee ¡hoy!")).toBeNull();
    expect(fontTag("القهوة")).toBe("\\fnNoto Sans Arabic");
    expect(fontTag("coffee")).toBe("");
  });
  it("still leaves out scripts without a font", () => {
    expect(hasUnsupportedScript("ภาษาไทย")).toBe(true);
    expect(hasUnsupportedScript("漢字")).toBe(true);
    expect(hasUnsupportedScript("मलयालम and English")).toBe(false);
  });
});

describe("captions in other scripts", () => {
  const plan = {
    width: 1080, height: 1920, fps: 30, clips: [],
    headlines: [{ atSec: 0, durSec: 2, parts: [{ text: "ഇന്ന് തന്നെ" }] }, { atSec: 2, durSec: 2, parts: [{ text: "قهوة طازجة كل صباح" }], lux: true }],
    captions: [{ atSec: 4, words: [{ text: "आज", startSec: 0, endSec: 0.4 }, { text: "ही", startSec: 0.4, endSec: 0.8 }] }],
  } as unknown as EditPlan;
  it("switches to the matching font on every caption line", () => {
    const ass = buildAss(plan);
    expect(ass).toContain("\\fnNoto Sans Malayalam");
    expect(ass).toContain("\\fnNoto Sans Arabic");
    expect(ass).toContain("\\fnNoto Sans Devanagari");
  });
  it("does not type an end card letter by letter in a script where letters join", () => {
    const ar = buildEndCardAss({ lines: ["مقهى الصباح"], seconds: 2, anim: "letters", accent: "FF4B1F" } as never, 1080, 1920);
    expect(ar).toContain("\\fnNoto Sans Arabic");
    expect(ar).not.toContain("\\fscx0");
    const en = buildEndCardAss({ lines: ["Morning Cafe"], seconds: 2, anim: "letters", accent: "FF4B1F" } as never, 1080, 1920);
    expect(en).toContain("\\fscx0");
  });
});

describe("business type in any language", () => {
  it("reads one word from the answer and falls back to general", () => {
    expect(parseKind("fitness")).toBe("fitness");
    expect(parseKind("The kind is: Property.")).toBe("property");
    expect(parseKind("hmm not sure")).toBe("general");
  });
  it("never throws and sends the idea in its own language", async () => {
    expect(await createKindClassifier(async () => "fitness")("ദിവസവും വ്യായാമം")).toBe("fitness");
    expect(await createKindClassifier(async () => { throw new Error("boom"); })("x")).toBe("general");
    expect(buildKindPrompt("पहली बार घर", "Acme").user).toContain("पहली बार घर");
  });
});
