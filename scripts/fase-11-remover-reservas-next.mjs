/**
 * Fase 11 — remove rotas Next que ficaram como reserva dos prefixos
 * já desviados para o Nest (`Back_end/infra/nest-api-prefixos.txt`).
 *
 * Apaga `route.ts` e testes co-localizados (`route*.test.ts`). Não toca em
 * páginas, auth, nem rotas fora da lista. Idempotente.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const prefixosPath = path.join(root, "Back_end/infra/nest-api-prefixos.txt");
const lines = fs
  .readFileSync(prefixosPath, "utf8")
  .split(/\r?\n/)
  .map((l) => l.replace(/#.*$/, "").trim())
  .filter(Boolean);

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

function shouldDelete(filePath) {
  const base = path.basename(filePath);
  if (base === "route.ts") return true;
  // route.test.ts, route.integration.test.ts, route.foo.test.ts
  return /^route(\..+)?\.test\.tsx?$/.test(base);
}

function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) removeEmptyDirs(path.join(dir, e.name));
  }
  if (fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
  }
}

const deleted = [];
for (const pref of lines) {
  const rel = path.join(
    root,
    "Front_End",
    "src",
    "app",
    ...pref.replace(/^\//, "").split("/"),
  );
  for (const f of walk(rel)) {
    if (!shouldDelete(f)) continue;
    fs.unlinkSync(f);
    deleted.push(path.relative(root, f).split(path.sep).join("/"));
  }
  removeEmptyDirs(rel);
}

console.log(`Removidos ${deleted.length} arquivos.`);
for (const f of deleted) console.log(`- ${f}`);
