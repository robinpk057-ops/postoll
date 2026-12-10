import { describe, expect, it } from "vitest";
import { checkTextAgainstFacts, endCardLines, lockFacts } from "../lib/video-studio/locked-facts";

const facts = lockFacts([
  { kind: "name", value: "  Spice Garden  " },
  { kind: "address", value: "12 MG Road, Kochi" },
  { kind: "phone", value: "+91 98765 43210" },
]);

describe("locked facts", () => {
  it("trims and keeps the exact spelling the user typed", () => {
    expect(facts[0].value).toBe("Spice Garden");
  });
  it("passes text that uses the exact facts", () => {
    expect(checkTextAgainstFacts("Visit Spice Garden at 12 MG Road, Kochi. Call +91 98765 43210", facts)).toEqual([]);
  });
  it("flags a misspelt brand name", () => {
    const r = checkTextAgainstFacts("Visit Spise Garden today", facts);
    expect(r.length).toBe(1);
    expect(r[0].reason).toBe("near_miss");
  });
  it("flags a brand name with changed capitals", () => {
    expect(checkTextAgainstFacts("Visit spice garden today", facts).length).toBe(1);
  });
  it("flags a phone number with a changed digit", () => {
    const r = checkTextAgainstFacts("Call +91 98765 43211 now", facts);
    expect(r[0]?.reason).toBe("digits_changed");
  });
  it("still flags a typo when the correct name also appears elsewhere", () => {
    const r = checkTextAgainstFacts("Spice Garden biryani\nVisit Spise Garden today", facts);
    expect(r.length).toBe(1);
  });
  it("ignores unrelated text", () => {
    expect(checkTextAgainstFacts("Fresh biryani every day", facts)).toEqual([]);
  });
  it("builds the end card only from locked values", () => {
    expect(endCardLines(facts)).toEqual(["Spice Garden", "12 MG Road, Kochi", "+91 98765 43210"]);
  });
});

import { checkTextAgainstFacts as _check, lockFacts as _lock } from "../lib/video-studio/locked-facts";
describe("ordinary words are not typos of a brand name", () => {
  it("does not flag 'burger in' for Burger King, still flags 'Burger Kng'", () => {
    const f = _lock([{ kind: "name", value: "Burger King" }]);
    expect(_check("a burger in the shop", f)).toEqual([]);
    expect(_check("Burger Kng", f).length).toBe(1);
  });
});
