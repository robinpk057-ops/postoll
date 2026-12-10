/**
 * What makes a video feel made by a person instead of generated. These rules go into every
 * Director prompt, and the Director must answer with the concrete choices it makes for them.
 */
export const HUMAN_FEEL_RULES: string[] = [
  "Imperfection is real: slight handheld sway, natural light, a little grain. Avoid perfectly smooth, perfectly symmetrical, glossy 'AI render' footage.",
  "Show hands, objects, places and details rather than long close shots of faces. Never ask for a talking face, crowds, readable writing or many fingers in focus.",
  "Pick ONE restrained colour palette for the whole video (two main colours plus the brand accent). No rainbow grading.",
  "Use at most two type styles in a video, and keep on-screen words few. Text that explains what the picture already shows is clutter.",
  "Open on the most appetising or surprising frame, not a logo. Sound is part of the hook: a pour, a crack, a click, a street sound.",
  "Let the pacing breathe: a quick run of cuts, then one longer held shot, then the payoff. Do not cut at a metronome speed for the whole video.",
  "Music supports the place: a cafe is warm and light, a gym is hard and fast, a clinic is calm. No generic epic trailer music.",
  "Real details beat generic ones: use the business's real photos, real colours and real name wherever they exist.",
  "No fake claims: no invented prices, awards, reviews, before-and-after results or numbers.",
  "Food: keep the same burger or dish identical in every shot (same layers, same size, cooked state in order: raw, then cooked). Grease and sauce are tiny drops, never a big liquid splash or crown. A hot cooking surface shows steam and small sparks. Cheese is one normal slice that slumps only a little at the edges, never a blanket or a flood that swallows the food. Film the whole build on one and the same surface (the same grill, board or counter), never switching to a white plate until the final serving shot. Keep the bun the same type in every shot. Before writing the shots, decide one exact dish description (for a burger: number of patties, cheese, toppings, bun type, and the surface) and repeat those same words in every shot that shows the dish, including the final hero shot. Never add or drop a patty, topping or sauce from one shot to the next, and never bring in a plate, paper or tray that earlier shots did not have.",
];

export function humanFeelBrief(): string {
  return HUMAN_FEEL_RULES.map((r, i) => `${i + 1}. ${r}`).join("\n");
}
