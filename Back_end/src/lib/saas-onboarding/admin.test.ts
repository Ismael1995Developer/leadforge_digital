import { describe, expect, it } from "vitest";
import {
  computeMetrics,
  isSafeHref,
  stepCreateSchema,
  stepUpdateSchema,
} from "./admin";

describe("link do passo", () => {
  it("aceita caminho interno e https sem credenciais", () => {
    expect(isSafeHref("/flow/crm")).toBe(true);
    expect(isSafeHref("https://exemplo.com/ajuda")).toBe(true);
  });
  it("recusa redirecionamento aberto, esquemas perigosos e lixo", () => {
    for (const v of [
      "//evil.com",
      "/\\evil.com",
      "http://exemplo.com",
      "javascript:alert(1)",
      "https://u:p@exemplo.com",
      "/flow/ crm",
      "flow/crm",
      "",
    ]) {
      expect(isSafeHref(v)).toBe(false);
    }
  });
});

describe("validação do passo", () => {
  const base = {
    productKey: "leadforge_flow",
    title: "Crie um negócio",
    href: "/flow/crm",
    factKey: "flow.deal",
  };
  it("aceita e limpa marcas de tag do texto", () => {
    const r = stepCreateSchema.safeParse({ ...base, title: "<b>Olá</b>" });
    expect(r.success && r.data.title).toBe("Olá");
  });
  it("recusa fato de outro produto, produto inexistente e campo extra", () => {
    expect(
      stepCreateSchema.safeParse({ ...base, factKey: "lp.client" }).success,
    ).toBe(false);
    expect(
      stepCreateSchema.safeParse({ ...base, productKey: "x" }).success,
    ).toBe(false);
    expect(stepCreateSchema.safeParse({ ...base, admin: true }).success).toBe(
      false,
    );
  });
  it("a atualização não deixa trocar o fato", () => {
    expect(stepUpdateSchema.safeParse({ factKey: "flow.task" }).success).toBe(
      false,
    );
    expect(stepUpdateSchema.safeParse({ active: false }).success).toBe(true);
  });
});

describe("métricas de conclusão e abandono", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const steps = [
    { id: "s1", title: "A" },
    { id: "s2", title: "B" },
  ];
  const d = (iso: string) => new Date(iso);
  it("conta concluída, abandonada e em andamento", () => {
    const orgs = [
      { id: "done", createdAt: d("2026-10-01T00:00:00Z") },
      { id: "aband", createdAt: d("2026-10-01T00:00:00Z") },
      { id: "nova", createdAt: d("2026-11-20T00:00:00Z") },
      { id: "ativa", createdAt: d("2026-10-01T00:00:00Z") },
    ];
    const progress = [
      {
        organizationId: "done",
        stepId: "s1",
        firstDoneAt: d("2026-10-02T00:00:00Z"),
      },
      {
        organizationId: "done",
        stepId: "s2",
        firstDoneAt: d("2026-10-03T00:00:00Z"),
      },
      {
        organizationId: "aband",
        stepId: "s1",
        firstDoneAt: d("2026-10-05T00:00:00Z"),
      },
      {
        organizationId: "ativa",
        stepId: "s1",
        firstDoneAt: d("2026-11-22T00:00:00Z"),
      },
      { organizationId: "ativa", stepId: "s2", firstDoneAt: null },
    ];
    const m = computeMetrics({ orgs, steps, progress, now });
    expect(m.organizations).toBe(4);
    expect(m.completed).toBe(1);
    expect(m.abandoned).toBe(1);
    expect(m.steps.map((s) => [s.stepId, s.done, s.rate])).toEqual([
      ["s1", 3, 75],
      ["s2", 1, 25],
    ]);
  });
  it("sem organizações, a taxa é indefinida (não zero)", () => {
    const m = computeMetrics({ orgs: [], steps, progress: [], now });
    expect(m.steps.every((s) => s.rate === null)).toBe(true);
  });
  it("progresso de passo que saiu da lista não conta", () => {
    const m = computeMetrics({
      orgs: [{ id: "o", createdAt: d("2026-11-23T00:00:00Z") }],
      steps,
      progress: [
        {
          organizationId: "o",
          stepId: "apagado",
          firstDoneAt: d("2026-11-23T00:00:00Z"),
        },
      ],
      now,
    });
    expect(m.completed).toBe(0);
    expect(m.steps.every((s) => s.done === 0)).toBe(true);
  });
});
