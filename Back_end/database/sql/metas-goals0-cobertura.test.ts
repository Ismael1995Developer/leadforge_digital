/**
 * O SQL de cobertura das fontes de metas (GOALS.0) é SOMENTE LEITURA —
 * verificado sem tocar em banco.
 *
 * Quem roda o arquivo num banco real é a pessoa que opera o banco; o agente
 * que o escreveu nunca o executa em produção. A garantia não depende de boa
 * vontade: a transação é `READ ONLY` (o Postgres recusa escrita) e este teste
 * barra comando de escrita e coluna de dado pessoal que alguém acrescente.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSqlStatements } from "./statements";

const ARQUIVO = join(
  process.cwd(),
  "Back_end/database/sql/metas-goals0-cobertura.sql",
);
const todos = readSqlStatements(ARQUIVO);
const consultas = todos.filter((s) => s.label !== null);

/** Sem literais e sem identificadores entre aspas: "deletedAt" não é DELETE. */
const semTextos = (sql: string) =>
  sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"[^"]*"/g, '""');

describe("metas-goals0-cobertura.sql", () => {
  it("abre em READ ONLY e fecha com ROLLBACK — nada é confirmado", () => {
    expect(todos[0].sql).toMatch(/^BEGIN( TRANSACTION)? READ ONLY$/i);
    expect(todos[todos.length - 1].sql).toMatch(/^ROLLBACK$/i);
  });

  it("só há SELECT entre a abertura e o fim", () => {
    expect(consultas.length).toBeGreaterThan(0);
    for (const c of consultas) {
      expect(c.sql, c.label ?? "").toMatch(/^SELECT\b/i);
    }
  });

  it("nenhum comando de escrita, DDL, bloqueio ou controle de transação", () => {
    const proibidos =
      /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|REINDEX|REFRESH|LOCK|COMMENT|SET|COMMIT|SAVEPOINT|EXECUTE|PREPARE|NOTIFY|LISTEN)\b/i;
    for (const c of consultas) {
      expect(semTextos(c.sql), c.label ?? "").not.toMatch(proibidos);
    }
  });

  it("nenhuma consulta devolve dado pessoal, texto livre ou valor", () => {
    // Coluna sensível projetada como saída (`i."amount",` ou `... AS x`).
    // Usada só dentro de filtro/comparação (`d."estimatedValue" IS DISTINCT
    // FROM`), ela não sai na resposta; alias de contagem (`AS "total"`) idem.
    const sensivel =
      /(\b\w+\."(name|email|phone|companyName|description|notes|message|title|document|cpf|cnpj|address|amount|paidAmount|estimatedValue|total|price|snapshot|metadata)"\s*(,|AS\b|$)|password|secret|token)/i;
    for (const c of consultas) {
      // Só as listas de colunas importam; filtros e junções podem usar valores.
      const listas = [...c.sql.matchAll(/\bSELECT\b([\s\S]*?)\bFROM\b/gi)];
      for (const [, colunas] of listas) {
        expect(colunas, c.label ?? "").not.toMatch(sensivel);
      }
    }
  });

  it("cada consulta tem o próprio rótulo Qnn, sem repetição e em ordem", () => {
    expect(consultas.map((c) => c.label)).toEqual(
      Array.from(
        { length: 19 },
        (_, i) => `Q${String(i + 1).padStart(2, "0")}`,
      ),
    );
  });
});
