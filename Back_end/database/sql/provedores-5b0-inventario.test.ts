/**
 * O SQL do inventário 5B.0 é SOMENTE LEITURA — verificado sem tocar em banco.
 *
 * Quem roda o arquivo em produção é a pessoa que opera o banco; o agente que o
 * escreveu nunca o executa lá. A garantia não depende de boa vontade: a
 * transação é `READ ONLY` (o Postgres recusa escrita) e este teste barra
 * comando de escrita e coluna sensível que alguém acrescente depois.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSqlStatements } from "./statements";

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/provedores-5b0-inventario.sql",
);
const todos = readSqlStatements(ARQUIVO);
const consultas = todos.filter((s) => s.label !== null);

/** Sem literais e sem identificadores entre aspas: "updatedAt" não é UPDATE. */
const semTextos = (sql: string) =>
  sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '""');

describe("provedores-5b0-inventario.sql", () => {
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

  it("nenhuma consulta escolhe dado pessoal, segredo ou id de conta externa", () => {
    const sensivel =
      /(password|e-?mail|phone|telefone|secret|token|description|address|cpf|cnpj|companyName|"externalId"\s*(,|AS|$)|"externalProjectId"\s*(,|AS|$))/i;
    for (const c of consultas) {
      // Só as listas de colunas importam; filtros e junções podem usar ids.
      const listas = [...c.sql.matchAll(/\bSELECT\b([\s\S]*?)\bFROM\b/gi)];
      expect(listas.length, c.label ?? "").toBeGreaterThan(0);
      for (const [, colunas] of listas) {
        expect(colunas, c.label ?? "").not.toMatch(sensivel);
      }
    }
  });

  it("cada consulta tem o próprio rótulo Qnn, sem repetição e em ordem", () => {
    const rotulos = consultas.map((c) => c.label);
    expect(rotulos).toEqual(
      Array.from(
        { length: 17 },
        (_, i) => `Q${String(i + 1).padStart(2, "0")}`,
      ),
    );
  });
});
