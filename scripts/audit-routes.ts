import fs from "fs";
import path from "path";

const cwd = process.cwd();
const apiRoot = path.resolve(cwd, "app", "api");
const publicRoutesPath = path.resolve(cwd, "scripts", "public-routes.json");

let publicRoutes = new Set<string>();
if (fs.existsSync(publicRoutesPath)) {
  const parsed = JSON.parse(fs.readFileSync(publicRoutesPath, "utf8"));
  if (Array.isArray(parsed)) {
    publicRoutes = new Set(parsed.map((item) => String(item).replace(/\\/g, "/")));
  }
}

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

function validateAuthImplementation(rel: string, authType: string, content: string): string | null {
  const normalized = authType.toLowerCase();

  if (/\(a\)|user session/.test(normalized)) {
    const hasSessionCall = /requireAuthenticatedUser\b|\.auth\.getUser\b/.test(content);
    const isDeclaredAdminAuth = /\badmin-only via verifyAdminRequest\b/i.test(authType);
    const hasAdminAuth = /\bverifyAdminRequest\b/.test(content);
    if (isDeclaredAdminAuth) {
      if (!hasAdminAuth) {
        return `Declares admin auth (${authType}) but lacks verifyAdminRequest`;
      }
    } else if (!hasSessionCall) {
      return `Declares user-session auth (${authType}) but lacks requireAuthenticatedUser or getUser()`;
    }
  }

  if (/\(b\)|cron secret/.test(normalized)) {
    if (!/verifyCronSecret\b/.test(content)) {
      return `Declares cron auth (${authType}) but lacks verifyCronSecret`;
    }
  }

  if (/\(c\)|api key|api-key/.test(normalized)) {
    if (!/(hashApiKey\b|key_hash)/.test(content)) {
      return `Declares API-key auth (${authType}) but lacks API-key hash lookup (hashApiKey / key_hash)`;
    }
  }

  if (/\(d\)|webhook signature|stripe/.test(normalized)) {
    if (!/constructEvent\b/.test(content)) {
      return `Declares webhook signature auth (${authType}) but lacks constructEvent`;
    }
  }

  if (/\(e\)|public_route|public route/.test(normalized)) {
    const hasMarker = /\/\/\s*PUBLIC_ROUTE\b/.test(content);
    const inAllowlist = publicRoutes.has(rel);
    if (!hasMarker || !inAllowlist) {
      return `Declares public auth (${authType}) but requires both // PUBLIC_ROUTE in file and entry in scripts/public-routes.json (marker=${hasMarker}, allowlist=${inAllowlist})`;
    }
  }

  return null;
}

const routeFiles = walkRouteFiles(apiRoot);
const failures: string[] = [];

console.log(`Auditing ${routeFiles.length} API route files...\n`);

for (const file of routeFiles) {
  const rel = path.relative(cwd, file).replace(/\\/g, "/");
  const content = fs.readFileSync(file, "utf8");
  const authMatch = content.match(/Auth type:\s*(.+)/i);
  const authType = authMatch ? authMatch[1].trim() : "MISSING";
  const hasZod = /from\s+["']zod["']/.test(content) ? "yes" : "no";
  const hasRate = /(checkRateLimit|requireAuthenticatedUser|checkApiKeyRateLimit|checkIpRateLimit|check_rate_limit)\b/.test(content) ? "yes" : "no";
  const hasCredits = /(checkAndDeductCredits|withCredits|refundCredits)\b/.test(content) ? "yes" : "no";

  console.log(`${rel} | auth=${authType} | zod=${hasZod} | rate=${hasRate} | credits=${hasCredits}`);

  if (!authMatch) {
    failures.push(`${rel}: missing declared Auth type`);
    continue;
  }

  const mismatch = validateAuthImplementation(rel, authType, content);
  if (mismatch) {
    failures.push(`${rel}: ${mismatch}`);
  }
}

if (failures.length > 0) {
  console.error(`\nAUDIT FAILED (${failures.length} issue(s)):`);
  for (const item of failures) {
    console.error(` - ${item}`);
  }
  process.exit(1);
}

console.log("\nAll API routes declare valid and verified auth types.");