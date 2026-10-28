import fs from "node:fs";
import path from "node:path";

const lines = fs
  .readFileSync("Back_end/infra/nest-api-prefixos.txt", "utf8")
  .split(/\r?\n/)
  .map((l) => l.replace(/#.*$/, "").trim())
  .filter(Boolean);

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(p.split(path.sep).join("/"));
  }
  return acc;
}

const left = [];
for (const pref of lines) {
  const rel = path.join(
    "Front_End/src/app",
    ...pref.replace(/^\//, "").split("/"),
  );
  left.push(...walk(rel));
}
console.log(`LEFT=${left.length}`);
for (const f of left) console.log(f);
