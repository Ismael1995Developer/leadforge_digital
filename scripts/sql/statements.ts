/**
 * Lê um arquivo .sql em comandos individuais, com o rótulo `Qnn` de cada um.
 *
 * Só serve para arquivos escritos no formato de `tickets-multitenant-e0.sql`:
 * cada comando termina com `;` no fim da linha, e comentário é uma linha
 * inteira começando com `--` (sem `;` dentro). É o mesmo idioma de
 * `repository.prospeccao-migration.integration.test.ts`, mas exportável, com
 * rótulo, e recusando comando sem terminador em vez de descartá-lo em silêncio.
 */

import { readFileSync } from "node:fs";

export interface SqlStatement {
  /** `Q03`, lido do comentário que antecede o comando. `null` em BEGIN/ROLLBACK. */
  label: string | null;
  /** O comando, sem o `;` final. */
  sql: string;
}

export function readSqlStatements(path: string): SqlStatement[] {
  const out: SqlStatement[] = [];
  let label: string | null = null;
  let buffer: string[] = [];

  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("--")) {
      const m = /^--\s*(Q\d+)\b/.exec(trimmed);
      if (m) label = m[1];
      continue;
    }
    if (!trimmed && buffer.length === 0) continue;
    buffer.push(line);
    if (trimmed.endsWith(";")) {
      const sql = buffer.join("\n").trim().replace(/;$/, "").trim();
      const control = /^(BEGIN|ROLLBACK)\b/i.test(sql);
      out.push({ label: control ? null : label, sql });
      buffer = [];
    }
  }

  if (buffer.some((l) => l.trim())) {
    throw new Error(`${path}: comando final sem ";" no fim da linha.`);
  }
  return out;
}
