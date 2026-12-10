import { describe, expect, it } from "vitest";
import { allowedFor, parseBrief, briefForWriter } from "../lib/video-studio/director/brief";
import { buildDirectorPrompt, createDirector } from "../lib/video-studio/director/director";
import { CAPABILITIES, liveCapabilities } from "../lib/video-studio/director/capabilities";
import { buildReferencePrompt, parseReference } from "../lib/video-studio/director/reference";
import { pickKit } from "../lib/video-studio/style-library";
import { pickTrend } from "../lib/video-studio/trends";

const fallback = () => ({ trend: pickTrend("food", "s", [], "cafe"), kit: pickKit("cafe", "s"), music: "cafe-groove" });
const good = (o: object) => JSON.stringify({ concept: "c", hook: "h", story: ["a", "b"], humanFeel: ["x"], avoid: ["y"], ...o });

describe("director brief", () => {
  it("keeps valid ids and replaces invalid or misplaced ones with the fallback", () => {
    const a = allowedFor("cafe");
    const fb = fallback();
    const b = parseBrief(good({ trend: a.trend[0], look: "neon-night", type: "not-a-font", rhythm: a.rhythm[0], music: "synth-night" }), a, fb);
    expect(b.trend).toBe(a.trend[0]);
    expect(b.source.trend).toBe("director");
    expect(b.look).toBe(fb.kit.look.id); // neon-night does not suit a cafe
    expect(b.type).toBe(fb.kit.type.id);
    expect(b.music).toBe("cafe-groove"); // synth-night is not a cafe music style
    expect(b.source.look).toBe("fallback");
  });
  it("tolerates text around the JSON and trims long fields", () => {
    const b = parseBrief("Here you go:\n" + good({ concept: "x".repeat(900) }) + "\nDone", allowedFor("cafe"), fallback());
    expect(b.concept.length).toBe(400);
  });
  it("never offers the offer template as a free choice", () => {
    expect(allowedFor("cafe").trend).not.toContain("offer-countdown");
  });
  it("leaves out the story beats when the owner listed scenes", () => {
    const b = parseBrief(good({}), allowedFor("cafe"), fallback());
    expect(briefForWriter(b)).toContain("STORY BEATS");
    expect(briefForWriter(b, { withStory: false })).not.toContain("STORY BEATS");
  });
});

describe("director call", () => {
  const input = { idea: "latte art", kind: "cafe" as const, totalSeconds: 10, hasRealPhotos: true, fallback: fallback() };
  it("only lists styles that fit the business and capabilities that are live", () => {
    const p = buildDirectorPrompt(input);
    expect(p.system).toContain("trend: ");
    expect(p.system).not.toContain("neon-night");
    expect(p.system).not.toContain("motion-graphics-templates");
    expect(p.system).toContain("beat");
  });
  it("returns the checked brief, and null (never throws) when the model fails", async () => {
    const ok = await createDirector(async () => good({ trend: allowedFor("cafe").trend[1] }))(input);
    expect(ok?.trend).toBe(allowedFor("cafe").trend[1]);
    const logs: string[] = [];
    const bad = await createDirector(async () => { throw new Error("boom"); }, (m) => logs.push(m))(input);
    expect(bad).toBeNull();
    expect(logs[0]).toContain("boom");
    expect(await createDirector(async () => "no json here")(input)).toBeNull();
    let calls = 0;
    const flaky = createDirector(async () => { calls++; if (calls === 1) throw new Error("empty"); return good({}); });
    expect(await flaky(input)).not.toBeNull();
    expect(calls).toBe(2);
  });
});

describe("capabilities and reference study", () => {
  it("a new live capability reaches the prompt automatically", () => {
    CAPABILITIES.push({ id: "test-new", group: "motion", status: "live", since: "now", describe: "Brand new test effect." });
    expect(liveCapabilities().some((c) => c.id === "test-new")).toBe(true);
    expect(buildDirectorPrompt({ idea: "x", kind: "cafe", totalSeconds: 8, hasRealPhotos: false, fallback: fallback() }).system).toContain("Brand new test effect.");
    CAPABILITIES.pop();
  });
  it("parses a reference study and states the still-frame limit", () => {
    expect(buildReferencePrompt({ frames: ["a", "b"] }).system).toContain("still frames");
    const r = parseReference(JSON.stringify({ hook: "pour", structure: ["a"], pacing: "fast", shotTypes: ["macro"], colour: "warm", textStyle: "none", whyItWorks: ["w"], betterVersion: ["b"] }));
    expect(r.hook).toBe("pour");
    expect(r.betterVersion).toEqual(["b"]);
  });
});

describe("language and engine", () => {
  it("keeps a valid language code and engine, and falls back to footage for a wrong engine", () => {
    const ok = parseBrief(good({ language: "ml", languageName: "Malayalam", engine: "motion", engineReason: "a tips video" }), allowedFor("cafe"), fallback());
    expect(ok.language).toBe("ml");
    expect(ok.languageName).toBe("Malayalam");
    expect(ok.engine).toBe("motion");
    const bad = parseBrief(good({ language: "not a code!", engine: "hologram" }), allowedFor("cafe"), fallback());
    expect(bad.language).toBeUndefined();
    expect(bad.engine).toBe("footage");
  });
  it("tells the script writer which language to write the words in", () => {
    const b = parseBrief(good({ language: "hi", languageName: "Hindi" }), allowedFor("cafe"), fallback());
    expect(briefForWriter(b)).toContain("LANGUAGE: Hindi (hi)");
    expect(briefForWriter(parseBrief(good({}), allowedFor("cafe"), fallback()))).not.toContain("LANGUAGE:");
  });
  it("asks the Director for language and engine, and keeps camera notes in English", () => {
    const p = buildDirectorPrompt({ idea: "x", kind: "cafe", totalSeconds: 10, hasRealPhotos: false, fallback: fallback() });
    expect(p.system).toContain("LANGUAGE:");
    expect(p.system).toContain("ENGINE:");
    expect(p.system).toContain("never by whether photos exist");
  });
});

