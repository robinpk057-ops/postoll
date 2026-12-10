import { describe, expect, it } from "vitest";
import { ALL_KINDS, KIND_MUSIC, LOOKS, RHYTHMS, TYPE_LOOKS, detectKind, pickKit, rotate } from "../lib/video-studio/style-library";
import { TRENDS, pickTrend } from "../lib/video-studio/trends";
import { MUSIC_PROFILES, pickMusic } from "../lib/video-studio/music-profiles";
import { RECIPES, pickRecipe } from "../lib/video-studio/edit-recipes";
import { buildAss } from "../lib/video-studio/edit-plan";

const seeds = Array.from({ length: 60 }, (_, i) => "seed" + i);

describe("content kind", () => {
  it("reads the business from the idea", () => {
    expect(detectKind("default", "a reel for our coffee shop")).toBe("cafe");
    expect(detectKind("default", "weekend offer at our gym with a protein shake")).toBe("fitness");
    expect(detectKind("default", "bridal makeup at our salon")).toBe("beauty");
    expect(detectKind("default", "something nice")).toBe("general");
    expect(detectKind("default", "something nice", "wellness")).toBe("wellness");
  });
});

describe("right style on the right content", () => {
  it("every kind has at least one look, type, rhythm, trend and music", () => {
    for (const k of ALL_KINDS) {
      expect(LOOKS.some((l) => l.kinds === "*" || l.kinds.includes(k)), "look " + k).toBe(true);
      expect(TYPE_LOOKS.some((l) => l.kinds === "*" || l.kinds.includes(k)), "type " + k).toBe(true);
      expect(RHYTHMS.some((l) => l.kinds === "*" || l.kinds.includes(k)), "rhythm " + k).toBe(true);
      expect(TRENDS.some((t) => t.id !== "offer-countdown" && (t.kinds === "*" || t.kinds.includes(k))), "trend " + k).toBe(true);
    }
  });
  it("calm businesses never get club or neon styles", () => {
    for (const kind of ["wellness", "clinic", "jewellery"] as const) {
      for (const s of seeds) {
        const kit = pickKit(kind, s);
        expect(["neon-night"]).not.toContain(kit.look.id);
        expect(["club-cuts", "energetic"]).not.toContain(kit.rhythm.id);
        expect(["bungee", "anton", "staatliches"]).not.toContain(kit.type.id);
        expect(["neon-night", "hype-cuts", "speed-ramp"]).not.toContain(pickTrend("default", s, [], kind).id);
      }
    }
  });
  it("a spa never gets a fitness edit and a gym never gets a pastel one", () => {
    for (const s of seeds) {
      expect(["hype-cuts", "speed-ramp", "neon-night"]).not.toContain(pickTrend("wellness", s, [], "wellness").id);
      expect(["pastel-airy", "soft-glow", "matte-fade"]).not.toContain(pickKit("fitness", s).look.id);
    }
  });
  it("medical businesses never get before and after results", () => {
    for (const s of seeds) expect(pickTrend("wellness", s, [], "clinic").id).not.toBe("before-after");
  });
  it("an offer idea always gets the offer template", () => {
    expect(pickTrend("food", "x", [], "cafe", "20% off all cakes this weekend").id).toBe("offer-countdown");
    expect(pickTrend("food", "x", [], "cafe", "our new latte art").id).not.toBe("offer-countdown");
  });
});

describe("variety", () => {
  it("a cafe sees many different combinations over 60 days", () => {
    const looks = new Set(), types = new Set(), trends = new Set(), rhythms = new Set();
    for (const s of seeds) {
      const kit = pickKit("cafe", s);
      looks.add(kit.look.id); types.add(kit.type.id); rhythms.add(kit.rhythm.id);
      trends.add(pickTrend("food", s, [], "cafe").id);
    }
    expect(looks.size).toBeGreaterThanOrEqual(6);
    expect(types.size).toBeGreaterThanOrEqual(6);
    expect(trends.size).toBeGreaterThanOrEqual(6);
    expect(rhythms.size).toBeGreaterThanOrEqual(3);
  });
  it("is repeatable and skips recent picks", () => {
    expect(pickKit("cafe", "a").look.id).toBe(pickKit("cafe", "a").look.id);
    const first = rotate(LOOKS, "cafe", "a");
    expect(rotate(LOOKS, "cafe", "a", [first.id]).id).not.toBe(first.id);
  });
});

describe("music and edit rhythm", () => {
  it("every kind's music ids exist and every rhythm has a recipe", () => {
    for (const ids of Object.values(KIND_MUSIC)) for (const id of ids!) expect(MUSIC_PROFILES[id], id).toBeTruthy();
    for (const r of RHYTHMS) expect(RECIPES[r.recipe], r.recipe).toBeTruthy();
    expect(pickRecipe("food", "smooth-glide").id).toBe("smooth-glide");
    expect(pickRecipe("food").id).toBe("fast-food");
  });
  it("music follows the kind", () => {
    const ids = new Set(seeds.map((s) => pickMusic("wellness", s, undefined, "wellness").profile.id));
    expect([...ids].every((id) => KIND_MUSIC.wellness!.includes(id))).toBe(true);
  });
});

describe("type look in the editor", () => {
  it("uses the picked font, upper case and size", () => {
    const ass = buildAss({
      width: 1080, height: 1920, fps: 30, clips: [],
      typeLook: { fontName: "Bebas Neue", bold: false, upper: true, headSize: 200, quoteSize: 110, capSize: 130, spacing: 6, outline: 5 },
      headlines: [{ atSec: 1, durSec: 2, parts: [{ text: "fresh brew" }] }, { atSec: 4, durSec: 2, parts: [{ text: "every sip" }], lux: true }],
    });
    expect(ass).toContain("Style: Head,Bebas Neue,200,");
    expect(ass).toContain("Style: Lux,Bebas Neue,110,");
    expect(ass).toContain("FRESH BREW");
    expect(ass).toContain("EVERY SIP");
  });
  it("keeps the old look without a type look", () => {
    const ass = buildAss({ width: 1080, height: 1920, fps: 30, clips: [] });
    expect(ass).toContain("Style: Head,Poppins,150,");
    expect(ass).toContain("Style: Lux,Poppins,80,");
  });
});

describe("tone matching", () => {
  it("a calm video never gets a playful font or a loud rhythm", async () => {
    const { TYPE_LOOKS, pickKit } = await import("../lib/video-studio/style-library");
    for (const kind of ["cafe", "bakery", "beauty", "property"] as const) {
      for (const s of seeds) {
        const kit = pickKit(kind, s, {}, "calm");
        expect(["chewy", "bangers", "pacifico", "lobster", "marker", "anton", "bungee", "staatliches"]).not.toContain(kit.type.id);
        expect(["club-cuts", "energetic", "playful-pop"]).not.toContain(kit.rhythm.id);
      }
    }
    expect(TYPE_LOOKS.find((t) => t.id === "chewy")?.tones).toEqual(["playful"]);
  });
  it("every trend has a tone", () => {
    for (const t of TRENDS) expect(t.tone, t.id).toBeTruthy();
  });
});

describe("music sounds modern, not an old flute melody", () => {
  it("no content kind picks a flute, sitar or other folk lead on its own", () => {
    for (const kind of Object.keys(KIND_MUSIC)) {
      for (let i = 0; i < 40; i++) {
        const m = pickMusic("food", `seed-${kind}-${i}`, undefined, kind);
        expect(m.prompt.toLowerCase().replace(/no flute[^.]*\./, ""), `${kind}: ${m.profile.id}`).not.toMatch(/flute|bansuri|sitar|santoor|nadaswaram/);
      }
    }
  });
});
