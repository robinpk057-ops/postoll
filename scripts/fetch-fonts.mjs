// Downloads the free (Open Font Licence) fonts used by the style library into assets/fonts.
// Run once from the project folder:  node scripts/fetch-fonts.mjs
// Then commit assets/fonts so the render machine has them too.
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const GF = "https://raw.githubusercontent.com/google/fonts/main";
const FONTS = [
  ["Poppins-Bold.ttf", "poppins"], ["Poppins-ExtraBold.ttf", "poppins"], ["Poppins-Light.ttf", "poppins"],
  ["BebasNeue-Regular.ttf", "bebasneue"], ["Anton-Regular.ttf", "anton"], ["DMSerifDisplay-Regular.ttf", "dmserifdisplay"],
  ["AbrilFatface-Regular.ttf", "abrilfatface"], ["Pacifico-Regular.ttf", "pacifico"], ["Satisfy-Regular.ttf", "satisfy", "apache"],
  ["Lobster-Regular.ttf", "lobster"], ["Righteous-Regular.ttf", "righteous"], ["ArchivoBlack-Regular.ttf", "archivoblack"],
  ["Staatliches-Regular.ttf", "staatliches"], ["Bungee-Regular.ttf", "bungee"], ["Bangers-Regular.ttf", "bangers"],
  ["Chewy-Regular.ttf", "chewy", "apache"], ["PermanentMarker-Regular.ttf", "permanentmarker", "apache"],
];

const dir = join(process.cwd(), "assets", "fonts");
mkdirSync(dir, { recursive: true });
let failed = 0;
for (const [file, folder, lic = "ofl"] of FONTS) {
  const out = join(dir, file);
  if (existsSync(out)) { console.log("have   ", file); continue; }
  try {
    const res = await fetch(`${GF}/${lic}/${folder}/${file}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 10000) throw new Error("file too small");
    writeFileSync(out, buf);
    console.log("saved  ", file, Math.round(buf.length / 1024) + " KB");
  } catch (e) {
    failed++;
    console.log("FAILED ", file, String(e.message || e));
  }
}
console.log(failed ? `\n${failed} font(s) failed. Tell Claude which ones.` : "\nAll fonts ready. Commit assets/fonts.");
