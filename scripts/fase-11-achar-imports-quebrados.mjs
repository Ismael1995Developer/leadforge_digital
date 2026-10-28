import fs from "node:fs";
import path from "node:path";

const prefixes = fs
  .readFileSync("Back_end/infra/nest-api-prefixos.txt", "utf8")
  .split(/\r?\n/)
  .map((l) => l.replace(/#.*$/, "").trim())
  .filter(Boolean);

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      e.name === "node_modules" ||
      e.name === ".git" ||
      e.name === ".worktrees" ||
      e.name === ".next"
    )
      continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const re = /@\/app\/api\/[^"'`]+/g;
const hits = new Set();
for (const f of walk(".")) {
  const text = fs.readFileSync(f, "utf8");
  for (const m of text.matchAll(re)) {
    const imp = m[0];
    const pathPart = imp.replace("@/app", "");
    if (prefixes.some((p) => pathPart === p || pathPart.startsWith(`${p}/`))) {
      hits.add(`${path.relative(".", f).split(path.sep).join("/")}: ${imp}`);
    }
  }
}
for (const h of [...hits].sort()) console.log(h);
console.log(`COUNT=${hits.size}`);
