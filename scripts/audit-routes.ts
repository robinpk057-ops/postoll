import fs from "fs";
import path from "path";

const apiRoot = path.resolve(process.cwd(), "app", "api");

function walkRouteFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkRouteFiles(full));
    } else if (entry.isFile() && entry.name === "route.ts") {
      files.push(full);
    }
  }
  return files.sort();
}

const routeFiles = walkRouteFiles(apiRoot);
const missingAuth: string[] = [];

console.log(`Auditing ${routeFiles.length} API route files...\n`);

for (const file of routeFiles) {
  const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
  const content = fs.readFileSync(file, "utf8");
  const authMatch = content.match(/Auth type:\s*(.+)/i);
  const authType = authMatch ? authMatch[1].trim() : "MISSING";
  const hasZod = /from\s+["']zod["']/.test(content) ? "yes" : "no";
  const hasRate = /checkRateLimit|requireAuthenticatedUser|checkApiKeyRateLimit|checkIpRateLimit/.test(content) ? "yes" : "no";
  const hasCredits = /checkAndDeductCredits|withCredits|refundCredits/.test(content) ? "yes" : "no";

  console.log(`${rel} | auth=${authType} | zod=${hasZod} | rate=${hasRate} | credits=${hasCredits}`);

  if (!authMatch) {
    missingAuth.push(rel);
  }
}

if (missingAuth.length > 0) {
  console.error(`\nERROR: ${missingAuth.length} route(s) lack a declared Auth type:`);
  for (const r of missingAuth) {
    console.error(` - ${r}`);
  }
  process.exit(1);
}

console.log("\nAll API routes declare an auth type.");
