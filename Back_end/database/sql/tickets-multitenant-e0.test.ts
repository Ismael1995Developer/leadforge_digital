/**
 * O SQL do E0 é SOMENTE LEITURA — verificado sem tocar em banco.
 *
 * Quem roda este arquivo é a pessoa que opera o banco de produção; ele nunca é
 * executado pelo agente que o escreveu. Por isso a garantia não pode depender
 * de boa vontade: a transação é `READ ONLY` (o Postgres recusa escrita) e este
 * teste barra qualquer comando de escrita, e qualquer coluna sensível, que
 * alguém acrescente depois.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSqlStatements } from "./statements";

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/tickets-multitenant-e0.sql",
);
const todos = readSqlStatements(ARQUIVO);
const consultas = todos.filter((s) => s.label !== null);

/** Sem literais e sem identificadores entre aspas: "updatedAt" não é UPDATE. */
const semTextos = (sql: string) =>
  sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '""');

describe("tickets-multitenant-e0.sql", () => {
  it("abre em READ ONLY e fecha com ROLLBACK — nada é confirmado", () => {
    expect(todos[0].sql).toMatch(/^BEGIN TRANSACTION READ ONLY$/i);
    expect(todos[todos.length - 1].sql).toMatch(/^ROLLBACK$/i);
  });

  it("só há SELECT/WITH entre a abertura e o fim", () => {
    expect(consultas.length).toBeGreaterThan(0);
    for (const c of consultas) {
      expect(c.sql, c.label ?? "").toMatch(/^(SELECT|WITH)\b/i);
    }
  });

  it("nenhum comando de escrita, DDL, bloqueio ou controle de transação", () => {
    const proibidos =
      /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|REINDEX|REFRESH|LOCK|COMMENT|SET|COMMIT|SAVEPOINT|EXECUTE|PREPARE|NOTIFY|LISTEN)\b/i;
    for (const c of consultas) {
      expect(semTextos(c.sql), c.label ?? "").not.toMatch(proibidos);
    }
  });

  it("nenhuma consulta escolhe dado pessoal ou segredo", () => {
    const sensivel =
      /(password|e-?mail|phone|telefone|secret|token|requester|description|address|cpf|cnpj)/i;
    for (const c of consultas) {
      expect(semTextos(c.sql), c.label ?? "").not.toMatch(sensivel);
    }
  });

  it("cada consulta tem o próprio rótulo Qnn, sem repetição", () => {
    const rotulos = consultas.map((c) => c.label);
    expect(new Set(rotulos).size).toBe(rotulos.length);
    // Q01..Q11: se alguém remover ou duplicar uma, o documento fica desatualizado.
    expect(rotulos).toEqual(
      Array.from(
        { length: 11 },
        (_, i) => `Q${String(i + 1).padStart(2, "0")}`,
      ),
    );
  });

  it("o leitor recusa comando sem terminador, em vez de descartá-lo", () => {
    const dir = mkdtempSync(join(tmpdir(), "e0-sql-"));
    try {
      const arquivo = join(dir, "sem-terminador.sql");
      writeFileSync(arquivo, "-- Q01 teste\nSELECT 1\n");
      expect(() => readSqlStatements(arquivo)).toThrow(/sem ";"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("tickets-multitenant-m1-backfill.proposta.sql — só INSERT, e ensaio por padrão", () => {
  const M1 = join(
    process.cwd(),
    "Back_end/database/sql/tickets-multitenant-m1-backfill.proposta.sql",
  );
  const stmts = readSqlStatements(M1);
  const corpo = semTextos(stmts.map((x) => x.sql).join("\n"));

  it("termina em ROLLBACK, nunca em COMMIT: quem quiser confirmar troca de propósito", () => {
    expect(stmts[stmts.length - 1].sql).toMatch(/^ROLLBACK$/i);
    expect(corpo).not.toMatch(/\bCOMMIT\b/i);
  });

  it("não roda sem edição: o tenant é um placeholder", () => {
    expect(readFileSync(M1, "utf8")).toContain("<TENANT_ID>");
  });

  it("só INSERT com DO NOTHING — nada de UPDATE, DELETE, DDL ou DO UPDATE", () => {
    expect(corpo.match(/\bINSERT\b/gi)).toHaveLength(1);
    expect(corpo).toMatch(/ON CONFLICT \([^)]*\) DO NOTHING/i);
    expect(corpo).not.toMatch(
      /\b(UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY)\b/i,
    );
  });

  it("o papel é sempre member: o backfill não promove ninguém", () => {
    const bruto = readFileSync(M1, "utf8")
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(bruto).toContain("'member'");
    expect(bruto).not.toMatch(/'owner'/i);
  });
});
