/**
 * Aplica migrations no banco de TESTE (leadforge_test) e gera o client.
 *
 * Fonte da URL (nessa ordem):
 * 1. process.env.TEST_DATABASE_URL
 * 2. .env.prospect.test.local
 * 3. .env.local
 *
 * Nunca usa DATABASE_URL / leadforge_dev.
 *
 * Uso:
 *   node scripts/migrate-test.mjs
 *   npm run db:migrate:test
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
  const fromProspect = readEnvFile(
    resolve(process.cwd(), ".env.prospect.test.local"),
  );
  if (fromProspect.TEST_DATABASE_URL) return fromProspect.TEST_DATABASE_URL;
  const fromLocal = readEnvFile(resolve(process.cwd(), ".env.local"));
  if (fromLocal.TEST_DATABASE_URL) return fromLocal.TEST_DATABASE_URL;
  return null;
}

function assertSafeTestUrl(url) {
  let name;
  try {
    name = new URL(url).pathname.replace(/^\//, "");
  } catch {
    throw new Error("TEST_DATABASE_URL malformada.");
  }
  if (!name.endsWith("_test") && !name.endsWith("_ci")) {
    throw new Error(
      `Recusado: "${name}" não é banco de teste (_test/_ci). ` +
        "Nunca rode este script contra leadforge_dev ou produção.",
    );
  }
}

const url = resolveTestDatabaseUrl();
if (!url) {
  console.error(
    "TEST_DATABASE_URL ausente. Defina em .env.prospect.test.local ou .env.local.",
  );
  process.exit(1);
}

assertSafeTestUrl(url);

const masked = url.replace(/:([^:@]+)@/, ":***@");
console.log(`Migrando banco de teste: ${masked}`);

const env = { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { env, stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run("npx", ["prisma", "migrate", "deploy"]);
run("npx", ["prisma", "generate"]);
console.log("OK — leadforge_test atualizado + Prisma Client gerado.");
