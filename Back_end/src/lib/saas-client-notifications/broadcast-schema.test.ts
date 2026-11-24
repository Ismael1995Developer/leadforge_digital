import { describe, expect, it } from "vitest";
import { broadcastCreateSchema, broadcastUpdateSchema } from "./broadcast";

describe("comunicado: criação e edição", () => {
  it("a criação aplica os padrões", () => {
    const b = broadcastCreateSchema.parse({
      kind: "NOTICE",
      category: "SYSTEM",
      title: "t",
      body: "b",
      startsAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(b).toMatchObject({
      products: [],
      packages: [],
      organizationIds: [],
      priority: 0,
      critical: false,
      sendEmail: false,
    });
  });

  it("REGRESSÃO: editar o título não apaga público, prioridade, crítico nem e-mail", () => {
    expect(broadcastUpdateSchema.parse({ title: "Novo" })).toEqual({
      title: "Novo",
    });
  });
});
