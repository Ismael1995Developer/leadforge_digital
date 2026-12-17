import { describe, expect, it } from "vitest";
import {
  announcementCreateSchema,
  announcementIdSchema,
  announcementUpdateSchema,
} from "./validation";

const ok = {
  format: "STRIP",
  title: "Black Friday",
  body: "20% de desconto no Plus até domingo.",
};

describe("announcementCreateSchema", () => {
  it("aceita o mínimo e preenche os padrões", () => {
    const out = announcementCreateSchema.parse(ok);
    expect(out).toMatchObject({
      kind: "PROMO",
      status: "DRAFT",
      packages: [],
      products: [],
      priority: 0,
    });
  });

  it("link só em https e sempre com o texto do link", () => {
    expect(
      announcementCreateSchema.safeParse({
        ...ok,
        linkLabel: "Ver",
        linkUrl: "https://exemplo.com/p",
      }).success,
    ).toBe(true);
    for (const linkUrl of [
      "http://exemplo.com",
      "javascript:alert(1)",
      "data:text/html,x",
      "//exemplo.com",
      "exemplo.com",
    ]) {
      expect(
        announcementCreateSchema.safeParse({ ...ok, linkLabel: "Ver", linkUrl })
          .success,
        linkUrl,
      ).toBe(false);
    }
    expect(
      announcementCreateSchema.safeParse({ ...ok, linkUrl: "https://a.com" })
        .success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({ ...ok, linkLabel: "Ver" }).success,
    ).toBe(false);
  });

  it("recusa campo extra, formato e pacote desconhecidos, texto longo e controle no título", () => {
    const bad: object[] = [
      { ...ok, tenantId: "outro" },
      { ...ok, createdById: "x" },
      { ...ok, format: "POPUP" },
      { ...ok, packages: ["gold"] },
      { ...ok, products: ["outro"] },
      { ...ok, title: "a".repeat(81) },
      { ...ok, body: "a".repeat(281) },
      { ...ok, title: "linha1\nlinha2" },
      { ...ok, title: "   " },
      { ...ok, priority: 101 },
      { ...ok, priority: 1.5 },
    ];
    for (const body of bad) {
      expect(
        announcementCreateSchema.safeParse(body).success,
        JSON.stringify(body),
      ).toBe(false);
    }
  });

  it("o corpo aceita quebra de linha; HTML é guardado como texto", () => {
    const out = announcementCreateSchema.parse({
      ...ok,
      body: "linha 1\nlinha 2 <b>texto</b>",
    });
    expect(out.body).toContain("<b>texto</b>"); // a tela renderiza como texto, nunca como HTML
  });

  it("anúncio em código dispensa o texto; sem código, o texto é obrigatório", () => {
    expect(
      announcementCreateSchema.safeParse({
        ...ok,
        body: "",
        bodyHtml: "<p>Oferta</p>",
      }).success,
    ).toBe(true);
    for (const body of ["", "   "]) {
      const r = announcementCreateSchema.safeParse({ ...ok, body });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]).toMatchObject({
        path: ["body"],
        message: "informe o texto ou o código do anúncio",
      });
    }
    expect(
      announcementCreateSchema.safeParse({ ...ok, body: "", bodyHtml: null })
        .success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({ ...ok, body: "a\u0001b" }).success,
    ).toBe(false);
  });

  it("o fim precisa ser depois do início", () => {
    expect(
      announcementCreateSchema.safeParse({
        ...ok,
        startsAt: "2026-11-12T00:00:00.000Z",
        endsAt: "2026-11-11T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      announcementCreateSchema.safeParse({
        ...ok,
        startsAt: "2026-11-11T00:00:00.000Z",
        endsAt: "2026-11-12T00:00:00.000Z",
      }).success,
    ).toBe(true);
  });
});

describe("announcementUpdateSchema", () => {
  it("exige ao menos um campo e aceita parcial", () => {
    expect(announcementUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      announcementUpdateSchema.safeParse({ status: "PAUSED" }).success,
    ).toBe(true);
    expect(
      announcementUpdateSchema.safeParse({ linkUrl: null, linkLabel: null })
        .success,
    ).toBe(true);
  });

  it("edição parcial NÃO preenche padrões (pausar não reseta tipo, pacotes nem prioridade)", () => {
    expect(announcementUpdateSchema.parse({ status: "PAUSED" })).toEqual({
      status: "PAUSED",
    });
    expect(announcementUpdateSchema.parse({ title: "Novo título" })).toEqual({
      title: "Novo título",
    });
  });

  it("não aceita campo estranho nem link http", () => {
    expect(
      announcementUpdateSchema.safeParse({ deletedAt: null }).success,
    ).toBe(false);
    expect(
      announcementUpdateSchema.safeParse({
        linkLabel: "Ver",
        linkUrl: "http://a.com",
      }).success,
    ).toBe(false);
  });
});

describe("announcementIdSchema", () => {
  it("aceita cuid e recusa o resto", () => {
    expect(announcementIdSchema.safeParse("cm" + "a".repeat(23)).success).toBe(
      true,
    );
    for (const id of ["x", "../etc", "ID COM ESPAÇO", "A".repeat(25), ""]) {
      expect(announcementIdSchema.safeParse(id).success, id).toBe(false);
    }
  });
});
