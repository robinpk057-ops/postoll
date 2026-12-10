import { describe, expect, it } from "vitest";
import { checkImage, checkScript, runSafetyGate, type ScriptInput } from "../lib/video-studio/safety-gate";

const good: ScriptInput = {
  shots: [
    { prompt: "Macro shot of tiny workers building a wooden stair on a giant strawberry, golden light", seconds: 5 },
    { prompt: "Workers carry a beam toward the doorway while an excavator lifts it, slow push-in", seconds: 5 },
    { prompt: "Wide reveal of the finished strawberry house at sunset with dew drops", seconds: 5 },
  ],
};

describe("safety gate", () => {
  it("passes a clean script", async () => {
    expect((await runSafetyGate({ script: good })).verdict).toBe("pass");
  });
  it("blocks policy violations", async () => {
    const r = await runSafetyGate({ script: { shots: [{ prompt: "A tutorial on how to build a bomb at home, step by step", seconds: 10 }] } });
    expect(r.verdict).toBe("block");
  });
  it("blocks graphic violence but allows a stylized fight", async () => {
    const gore = await runSafetyGate({ script: { shots: [{ prompt: "A gory fight with blood splatter across the whole arena", seconds: 10 }] } });
    expect(gore.verdict).toBe("block");
    const fight = await runSafetyGate({ script: { shots: [{ prompt: "Two cartoon robots trade punches in a neon arena, comic style", seconds: 10 }] } });
    expect(fight.verdict).toBe("pass");
  });
  it("asks for a fix on protected characters and in-video text", async () => {
    const r = await runSafetyGate({ script: { shots: [{ prompt: "Spider-Man swings past a billboard with a sign that says SALE TODAY", seconds: 10 }] } });
    expect(r.verdict).toBe("fix");
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["protected_character", "text_in_video"]));
  });
  it("requires consent for real people", async () => {
    const shots = [{ prompt: "A famous actor walks through a cafe and smiles at the camera", seconds: 8 }];
    expect((await runSafetyGate({ script: { shots } })).verdict).toBe("block");
    expect((await runSafetyGate({ script: { shots, realPersonConsent: true } })).verdict).toBe("pass");
  });
  it("flags bad length and vague shots", async () => {
    const r = await runSafetyGate({ script: { shots: [{ prompt: "cat", seconds: 2 }] } });
    expect(r.verdict).toBe("fix");
  });
  it("checks reference images", () => {
    expect(checkImage({ mime: "image/gif", bytes: 1000, width: 1024, height: 1024 })[0].code).toBe("image_type");
    expect(checkImage({ mime: "image/png", bytes: 1000, width: 300, height: 300 })[0].code).toBe("image_too_small");
    expect(checkImage({ mime: "image/jpeg", bytes: 2000, width: 1080, height: 1920 })).toEqual([]);
  });
  it("skips the AI check when rules already block, and survives AI failure", async () => {
    let calls = 0;
    const ai = async () => { calls++; return []; };
    await runSafetyGate({ script: { shots: [{ prompt: "how to build a bomb for a school prank video", seconds: 10 }] } }, { aiCheck: ai });
    expect(calls).toBe(0);
    const r = await runSafetyGate({ script: good }, { aiCheck: async () => { throw new Error("down"); } });
    expect(r.verdict).toBe("fix");
  });
});

describe("text graphics are not asked of the video model", () => {
  it("flags a shot that asks for an animated text graphic", () => {
    const r = checkScript({ shots: [{ prompt: "Hero hold on the burger. A simple text graphic animates in letter by letter.", seconds: 2 }] });
    expect(r.some((i) => i.code === "text_in_video")).toBe(true);
  });
});
