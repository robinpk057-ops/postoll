import fs from "fs";
import path from "path";

const root = process.cwd();
const apiRoot = path.join(root, "app", "api");
const missing: string[] = [];

function walk(dir: string) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.name === "route.ts") {
      const content = fs.readFileSync(full, "utf8");
      const hasHandler = /export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/.test(content);
      if (!hasHandler) return;
      const isCron = /[\\/]api[\\/]cron[\\/]/.test(full);
      const hasAuthGuard = isCron
        ? /verifyCronSecret/.test(content)
        : /(getUser|getSession|verifyCronSecret|withCredits|assertAuthenticated|requireUser)/.test(content);
      if (!hasAuthGuard) {
        missing.push(path.relative(root, full).replace(/\\/g, "/"));
      }
    }
  }
}

walk(apiRoot);
if (missing.length > 0) {
  console.error("Route audit failed. Routes missing auth guard:");
  for (const m of missing) console.error(" - " + m);
  process.exit(1);
}
console.log("Route audit passed.");