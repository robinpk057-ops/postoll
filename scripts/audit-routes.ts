import fs from "fs";
import path from "path";

const root = process.cwd();
const apiRoot = path.join(root, "app", "api");
const publicListPath = path.join(root, "scripts", "public-routes.json");

let publicRoutes: string[] = [];
if (fs.existsSync(publicListPath)) {
  const parsed: any = JSON.parse(fs.readFileSync(publicListPath, "utf8"));
  publicRoutes = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.routes) ? parsed.routes : [];
}

const checks: Record<string, RegExp> = {
  a: /requireAuthenticatedUser|auth\.getUser\(|\.getUser\(|getSession\(|verifyAdminRequest/,
  b: /verifyCronSecret\(/,
  c: /hashApiKey\(|key_hash/,
  d: /constructEvent\(/,
  e: /PUBLIC_ROUTE/,
};

const failures: string[] = [];
let okCount = 0;

function walk(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (entry.name !== "route.ts") continue;

    const content = fs.readFileSync(full, "utf8");
    if (!/export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/.test(content)) continue;

    const rel = path.relative(root, full).replace(/\\/g, "/");
    const header = content.match(/\/\/\s*Auth type:\s*\(([a-eA-E])\)[^\n]*/);

    if (!header) {
      failures.push(rel + "  -> no '// Auth type: (x)' declaration");
      continue;
    }

    const letter = header[1].toLowerCase();
    const headerLine = header[0];

    if (!checks[letter].test(content)) {
      failures.push(rel + "  -> declares (" + letter + ") but no matching auth call found");
      continue;
    }
    if (letter === "a" && /admin/i.test(headerLine) && !/verifyAdminRequest/.test(content)) {
      failures.push(rel + "  -> declares admin auth but no verifyAdminRequest");
      continue;
    }
    if (letter === "e" && !publicRoutes.includes(rel)) {
      failures.push(rel + "  -> declared public but not listed in scripts/public-routes.json");
      continue;
    }
    okCount += 1;
  }
}

walk(apiRoot);
console.log("Routes OK: " + okCount + "   Routes failing: " + failures.length);
if (failures.length > 0) {
  console.error("Route audit failed:");
  for (const f of failures) console.error(" - " + f);
  process.exit(1);
}
console.log("Route audit passed.");