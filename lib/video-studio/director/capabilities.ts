/**
 * Capability registry: everything the editor can really do today. The AI Director is only told
 * about "live" capabilities, so it never plans something the renderer cannot draw. When a new
 * ability is built (a new motion template, a new transition, a new text effect), add one entry
 * here with status "live" and every Director prompt includes it automatically.
 */
export type CapabilityGroup = "look" | "type" | "edit" | "motion" | "audio" | "photo" | "research";

export interface Capability {
  id: string;
  group: CapabilityGroup;
  /** One plain line the Director reads. */
  describe: string;
  status: "live" | "planned";
  since: string;
}

export const CAPABILITIES: Capability[] = [
  { id: "beat-cuts", group: "edit", status: "live", since: "2026-11", describe: "Cuts and transitions land on the music beat; tempo is detected and matched." },
  { id: "transitions", group: "edit", status: "live", since: "2026-11", describe: "Slides, wipes, fades, dissolves, circle open, pixelize, blur whip and white flash between scenes." },
  { id: "punch-zoom", group: "edit", status: "live", since: "2026-11", describe: "Punch-in and slow push-in zooms on any clip." },
  { id: "real-photo-push", group: "photo", status: "live", since: "2026-12", describe: "A real customer photo (shop front, product) is shown exactly, with a slow push-in, so signs and logos are never redrawn by AI." },
  { id: "letter-end-card", group: "motion", status: "live", since: "2026-12", describe: "Closing card where the brand name animates in letter by letter." },
  { id: "headline-text", group: "motion", status: "live", since: "2026-12", describe: "Big pop-in headline text per scene, or one quiet closing quote line." },
  { id: "word-captions", group: "motion", status: "live", since: "2026-11", describe: "Spoken-word captions where each word lights up as it is said." },
  { id: "colour-looks", group: "look", status: "live", since: "2026-12", describe: "16 colour grades (warm gold, golden hour, teal and orange, film grain, pastel, noir, neon night and more)." },
  { id: "type-looks", group: "type", status: "live", since: "2026-12", describe: "16 font looks, from clean modern to editorial serif, poster caps, scripts and comic." },
  { id: "music-styles", group: "audio", status: "live", since: "2026-12", describe: "12 instrumental music styles generated per video at a known tempo." },
  { id: "sfx", group: "audio", status: "live", since: "2026-11", describe: "Whoosh and thump sound effects on transitions and strong beats." },
  { id: "motion-graphics-templates", group: "motion", status: "planned", since: "", describe: "Offer cards, tip cards, animated charts drawn by code." },
  { id: "auto-quality-check", group: "research", status: "planned", since: "", describe: "Vision check of finished frames before delivery." },
];

export function liveCapabilities(): Capability[] {
  return CAPABILITIES.filter((c) => c.status === "live");
}

export function capabilityBrief(): string {
  return liveCapabilities().map((c) => `- ${c.describe}`).join("\n");
}
