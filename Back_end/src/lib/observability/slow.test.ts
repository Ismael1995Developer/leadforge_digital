import { beforeEach, describe, expect, it } from "vitest";
import {
  SLOW_REPORT_WINDOW_MS,
  resetSlowReports,
  routeLabel,
  shouldReportSlow,
  sqlTarget,
} from "./slow";

beforeEach(() => resetSlowReports());

describe("shouldReportSlow (Feature-045.10)", () => {
  it("um aviso por chave por janela", () => {
    const t0 = 1_000_000;
    expect(shouldReportSlow("route:GET /a", t0)).toBe(true);
    expect(shouldReportSlow("route:GET /a", t0 + 5_000)).toBe(false);
    expect(shouldReportSlow("route:GET /b", t0 + 5_000)).toBe(true);
    expect(shouldReportSlow("route:GET /a", t0 + SLOW_REPORT_WINDOW_MS)).toBe(
      true,
    );
  });
});

describe("routeLabel", () => {
  it("usa o padrão da rota quando o Express o conhece", () => {
    expect(
      routeLabel({
        method: "get",
        baseUrl: "/api/painel/crm",
        routePath: "/negocios/:id",
        originalUrl: "/api/painel/crm/negocios/abc?token=segredo",
      }),
    ).toBe("GET /api/painel/crm/negocios/:id");
  });

  it("sem padrão: tira a query string e troca ids por :id", () => {
    const label = routeLabel({
      method: "POST",
      originalUrl: "/api/painel/tarefas/cmwmrxd60001w3q24l1r6yiuf/mover?x=1",
    });
    expect(label).toBe("POST /api/painel/tarefas/:id/mover");
    expect(label).not.toContain("x=1");
  });
});

describe("sqlTarget", () => {
  it("só tabela e operação, nunca o conteúdo", () => {
    const sql = `SELECT "public"."Invoice"."id" FROM "public"."Invoice" WHERE "clientId" = $1 AND "email" = 'a@b.c'`;
    const target = sqlTarget(sql);
    expect(target).toBe("SELECT Invoice");
    expect(target).not.toContain("a@b.c");
    expect(sqlTarget(`UPDATE "public"."Task" SET "x" = $1`)).toBe(
      "UPDATE Task",
    );
    expect(sqlTarget(`INSERT INTO "public"."Payment" ("id") VALUES ($1)`)).toBe(
      "INSERT Payment",
    );
    expect(sqlTarget("BEGIN")).toBe("BEGIN ?");
  });
});
