/**
 * `npm run dev` — carrega os `.env*` da RAIZ e inicia o `next dev Front_End`
 * no mesmo processo (Bug-001, docs/bugs/Bug-001-env-local-nao-carrega-no-next.md).
 *
 * O Next só lê `.env*` da pasta do projeto que recebe (`Front_End/`), e os
 * arquivos ficam na raiz desde o PR #445. Carregar dentro do next.config não
 * basta: o Next recarrega o ambiente a partir de `Front_End/` nos processos
 * que atendem as rotas e apaga o que veio de fora. Carregando aqui, ANTES do
 * Next, tudo entra no ambiente inicial que todos os processos herdam.
 *
 * Mesma semântica do Next (`@next/env`): `.env.development.local`,
 * `.env.local`, `.env.development`, `.env`; variável já definida no shell nunca
 * é sobrescrita. `NODE_ENV` é fixado em `development` antes: o `.env` da raiz
 * traz `NODE_ENV=production` (o que o Next ignora, mas um carregador externo
 * aplicaria).
 *
 *   npm run dev                       # porta 3000
 *   npm run dev -- -p 3101            # argumentos extras vão para o next dev
 */

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { loadEnvConfig, updateInitialEnv } = require("@next/env");

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");

process.env.NODE_ENV ??= "development";
const { loadedEnvFiles, parsedEnv } = loadEnvConfig(raiz, true);
// O `@next/env` guarda o ambiente da 1ª chamada (esta, ANTES dos arquivos) e
// o Next o restaura ao recarregar `Front_End/`: sem isto, o que veio da raiz
// some nos processos que atendem as rotas.
updateInitialEnv(parsedEnv ?? {});
console.log(
  `[next-dev] .env da raiz: ${loadedEnvFiles.map((f) => f.path).join(", ") || "nenhum"}`,
);

const extras = process.argv.slice(2);
const temPorta = extras.some((a) => a === "-p" || a.startsWith("--port"));
process.argv = [
  process.argv[0],
  require.resolve("next/dist/bin/next"),
  "dev",
  "Front_End",
  "--turbo",
  ...(temPorta ? [] : ["-p", "3000"]),
  ...extras,
];
require("next/dist/bin/next");
