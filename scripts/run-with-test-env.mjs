/**
 * Carrega TEST_DATABASE_URL (de .env.prospect.test.local / .env.local) e
 * executa o comando seguinte. Uso no Windows sem `set -a; . file`.
 *
 *   node scripts/run-with-test-env.mjs vitest run Back_end/src/lib/email
 *   npm run test:email
 */

import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

function readEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function resolveTestDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL?.trim()) {
    return process.env.TEST_DATABASE_URL.trim();
  }
  for (const file of [".env.prospect.test.local", ".env.local"]) {
    const v = readEnvFile(resolve(process.cwd(), file)).TEST_DATABASE_URL;
    if (v) return v;
  }
  return null;
}

const url = resolveTestDatabaseUrl();
if (!url) {
  console.error(
    "TEST_DATABASE_URL ausente. Use .env.prospect.test.local ou .env.local.",
  );
  process.exit(1);
}

const name = new URL(url).pathname.replace(/^\//, "");
if (!name.endsWith("_test") && !name.endsWith("_ci")) {
  console.error(`Recusado: banco "${name}" não é _test/_ci.`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("Uso: node scripts/run-with-test-env.mjs <comando> [args...]");
  process.exit(1);
}

const env = {
  ...process.env,
  TEST_DATABASE_URL: url,
  DATABASE_URL: url,
};

// Windows + shell: escapar args com espaços/pipes; evitar DEP0190 concatenando
// sem aspas.
function quoteWin(arg) {
  if (!/[\s|"&<>^%]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

const cmdline = args.map(quoteWin).join(" ");
const r = spawnSync(cmdline, {
  env,
  stdio: "inherit",
  shell: true,
});
process.exit(r.status ?? 1);
