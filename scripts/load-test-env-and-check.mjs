/**
 * Carrega `.env.prospect.test.local` no process.env e executa `make check`.
 * Não imprime valores de env.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const file = ".env.prospect.test.local";
if (!existsSync(file)) {
  console.error("Falta .env.prospect.test.local");
  process.exit(1);
}

for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = trimmed.indexOf("=");
  if (eq < 1) continue;
  const key = trimmed.slice(0, eq).trim();
  let value = trimmed.slice(eq + 1).trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  process.env[key] = value;
}

if (!process.env.TEST_DATABASE_URL) {
  console.error("TEST_DATABASE_URL ausente no arquivo de teste");
  process.exit(1);
}

process.env.NODE_OPTIONS = [
  process.env.NODE_OPTIONS,
  "--max-old-space-size=8192",
]
  .filter(Boolean)
  .join(" ");

console.log("TEST_DATABASE_URL ok — iniciando make check");
const r = spawnSync("make", ["check"], {
  stdio: "inherit",
  env: process.env,
  shell: true,
});
process.exit(r.status ?? 1);
