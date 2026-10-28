#!/usr/bin/env node
/**
 * Lê Back_end/infra/nest-api-prefixos.txt e imprime a lista CSV para
 * API_NEST_PREFIXOS (build do Front_End / CD).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const arquivo = join(raiz, "Back_end", "infra", "nest-api-prefixos.txt");
const linhas = readFileSync(arquivo, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

process.stdout.write(linhas.join(","));
