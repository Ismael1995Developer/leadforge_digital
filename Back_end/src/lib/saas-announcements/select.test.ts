import { describe, expect, it } from "vitest";
import {
  isEligible,
  rankAnnouncements,
  selectAnnouncements,
  selectNews,
  selectPublic,
  effectivePlacements,
  type AnnouncementRow,
  type SelectionContext,
} from "./select";

const NOW = new Date("2026-11-11T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function row(over: Partial<AnnouncementRow> = {}): AnnouncementRow {
  return {
    id: "a1",
    kind: "PROMO",
    format: "STRIP",
    status: "ACTIVE",
    title: "Promoção",
    body: "Texto",
    linkLabel: null,
    linkUrl: null,
    packages: [],
    products: [],
    startsAt: null,
    endsAt: null,
    priority: 0,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    deletedAt: null,
    ...over,
  };
}

const ctx = (over: Partial<SelectionContext> = {}): SelectionContext => ({
  now: NOW,
  packageCode: "free",
  productKey: "leadforge_flow",
  dismissedIds: new Set(),
  ...over,
});

describe("isEligible", () => {
  it("ativo sem segmentação nem janela é elegível", () => {
    expect(isEligible(row(), ctx())).toBe(true);
  });

  it("recusa rascunho, pausado e apagado", () => {
    expect(isEligible(row({ status: "DRAFT" }), ctx())).toBe(false);
    expect(isEligible(row({ status: "PAUSED" }), ctx())).toBe(false);
    expect(isEligible(row({ deletedAt: NOW }), ctx())).toBe(false);
  });

  it("respeita a janela: início inclusivo, fim exclusivo", () => {
    expect(isEligible(row({ startsAt: NOW }), ctx())).toBe(true);
    expect(
      isEligible(row({ startsAt: new Date(NOW.getTime() + HOUR) }), ctx()),
    ).toBe(false);
    expect(isEligible(row({ endsAt: NOW }), ctx())).toBe(false);
    expect(
      isEligible(row({ endsAt: new Date(NOW.getTime() + HOUR) }), ctx()),
    ).toBe(true);
  });

  it("segmenta por pacote e por produto; lista vazia vale para todos", () => {
    expect(
      isEligible(row({ packages: ["plus"] }), ctx({ packageCode: "free" })),
    ).toBe(false);
    expect(
      isEligible(
        row({ packages: ["free", "plus"] }),
        ctx({ packageCode: "plus" }),
      ),
    ).toBe(true);
    expect(isEligible(row({ products: ["erp_juridico"] }), ctx())).toBe(false);
    expect(isEligible(row({ products: ["leadforge_flow"] }), ctx())).toBe(true);
  });

  it("não mostra o que o usuário já dispensou", () => {
    expect(
      isEligible(row({ id: "x" }), ctx({ dismissedIds: new Set(["x"]) })),
    ).toBe(false);
  });

  it("por padrão só promoções; novidades pedem o tipo explícito", () => {
    expect(isEligible(row({ kind: "NEWS" }), ctx())).toBe(false);
    expect(isEligible(row({ kind: "NEWS" }), ctx({ kind: "NEWS" }))).toBe(true);
  });
});

describe("selectAnnouncements", () => {
  it("devolve no máximo um por formato, na ordem faixa, cartão e popup", () => {
    const out = selectAnnouncements(
      [
        row({ id: "m", format: "MODAL" }),
        row({ id: "c", format: "CORNER" }),
        row({ id: "s", format: "STRIP" }),
        row({ id: "s2", format: "STRIP", priority: -1 }),
      ],
      ctx(),
    );
    expect(out.map((i) => i.id)).toEqual(["s", "c", "m"]);
  });

  it("vence a maior prioridade e, no empate, o mais novo", () => {
    const out = selectAnnouncements(
      [
        row({ id: "velho", priority: 1, createdAt: new Date("2026-10-01") }),
        row({ id: "novo", priority: 1, createdAt: new Date("2026-11-05") }),
        row({ id: "baixo", priority: 0, createdAt: new Date("2026-11-10") }),
      ],
      ctx(),
    );
    expect(out.map((i) => i.id)).toEqual(["novo"]);
  });

  it("não vaza segmentação, prioridade nem datas", () => {
    const [item] = selectAnnouncements(
      [
        row({
          packages: ["free"],
          priority: 7,
          startsAt: new Date("2026-11-01"),
        }),
      ],
      ctx(),
    );
    expect(Object.keys(item).sort()).toEqual([
      "body",
      "couponCode",
      "format",
      "frameHtml",
      "id",
      "imageUrl",
      "kind",
      "linkLabel",
      "linkUrl",
      "title",
    ]);
  });

  it("sem candidato devolve lista vazia", () => {
    expect(selectAnnouncements([], ctx())).toEqual([]);
  });
});

describe("selectNews", () => {
  const news = (over: Partial<AnnouncementRow> = {}) =>
    row({ kind: "NEWS", format: "STRIP", ...over });
  const base = {
    now: NOW,
    packageCode: "free",
    productKey: "leadforge_flow",
    readIds: new Set<string>(),
  };

  it("lista só novidades, da mais nova para a mais antiga, com a marca de lida", () => {
    const out = selectNews(
      [
        news({ id: "velha", createdAt: new Date("2026-10-01") }),
        news({ id: "nova", createdAt: new Date("2026-11-05") }),
        news({ id: "promo", kind: "PROMO" }),
        news({
          id: "meio",
          createdAt: new Date("2026-10-20"),
          startsAt: new Date("2026-11-01"),
        }),
      ],
      { ...base, readIds: new Set(["velha"]) },
    );
    expect(out.map((i) => i.id)).toEqual(["nova", "meio", "velha"]);
    expect(out.find((i) => i.id === "velha")?.read).toBe(true);
    expect(out.find((i) => i.id === "nova")?.read).toBe(false);
  });

  it("não há um por formato: duas novidades do mesmo formato aparecem", () => {
    const out = selectNews([news({ id: "a" }), news({ id: "b" })], base);
    expect(out).toHaveLength(2);
  });

  it("respeita janela, segmentação, rascunho e apagado", () => {
    const out = selectNews(
      [
        news({ id: "ok" }),
        news({ id: "plus", packages: ["plus"] }),
        news({ id: "erp", products: ["erp_juridico"] }),
        news({ id: "rascunho", status: "DRAFT" }),
        news({ id: "apagada", deletedAt: NOW }),
        news({ id: "futura", startsAt: new Date(NOW.getTime() + HOUR) }),
        news({ id: "vencida", endsAt: NOW }),
      ],
      base,
    );
    expect(out.map((i) => i.id)).toEqual(["ok"]);
  });

  it("limita a 30 e não vaza segmentação", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      news({ id: `n${i}`, createdAt: new Date(2026, 0, 1 + i) }),
    );
    const out = selectNews(many, base);
    expect(out).toHaveLength(30);
    expect(Object.keys(out[0]).sort()).toEqual([
      "body",
      "id",
      "linkLabel",
      "linkUrl",
      "publishedAt",
      "read",
      "title",
    ]);
  });
});

describe("rankAnnouncements (ponte do Legispro, Bug-033)", () => {
  it("devolve todos os elegíveis por formato e prioridade; o 1º de cada formato é o do /flow", () => {
    const rows = [
      row({ id: "popup", format: "MODAL", priority: 1 }),
      row({ id: "faixa-baixa", format: "STRIP", priority: 1 }),
      row({ id: "faixa-alta", format: "STRIP", priority: 5 }),
      row({ id: "so-flow", format: "CORNER", products: ["leadforge_flow"] }),
      row({ id: "canto", format: "CORNER", products: ["erp_juridico"] }),
    ];
    const legis = ctx({ productKey: "erp_juridico" });
    expect(rankAnnouncements(rows, legis).map((a) => a.id)).toEqual([
      "faixa-alta",
      "faixa-baixa",
      "canto",
      "popup",
    ]);
    expect(selectAnnouncements(rows, legis).map((a) => a.id)).toEqual([
      "faixa-alta",
      "canto",
      "popup",
    ]);
  });
});

describe("posições do anúncio (Feature-038.4)", () => {
  it("sem posições marcadas vale só o painel (comportamento anterior)", () => {
    expect(effectivePlacements(row())).toEqual(["DASHBOARD"]);
    expect(isEligible(row(), ctx())).toBe(true);
    expect(isEligible(row(), ctx({ placement: "LANDING" }))).toBe(false);
  });

  it("anúncio só da landing não aparece no painel; o que marca as duas aparece nas duas", () => {
    const landing = row({ placements: ["LANDING"] });
    expect(isEligible(landing, ctx())).toBe(false);
    expect(isEligible(landing, ctx({ placement: "LANDING" }))).toBe(true);
    const both = row({ placements: ["DASHBOARD", "PLANS"] });
    expect(isEligible(both, ctx())).toBe(true);
    expect(isEligible(both, ctx({ placement: "PLANS" }))).toBe(true);
    expect(isEligible(both, ctx({ placement: "UPGRADE" }))).toBe(false);
  });
});

describe("selectPublic", () => {
  const input = { now: NOW, productKey: "erp_juridico", position: "LANDING" };

  it("só os no ar, da posição, do produto e SEM segmentação por pacote", () => {
    const out = selectPublic(
      [
        row({ id: "ok", placements: ["LANDING"], products: ["erp_juridico"] }),
        row({ id: "todos", placements: ["LANDING"] }),
        row({
          id: "outro-produto",
          placements: ["LANDING"],
          products: ["leadforge_flow"],
        }),
        row({ id: "outra-posicao", placements: ["PLANS"] }),
        row({ id: "sem-posicao" }),
        row({ id: "so-plus", placements: ["LANDING"], packages: ["plus"] }),
        row({ id: "rascunho", placements: ["LANDING"], status: "DRAFT" }),
        row({ id: "novidade", placements: ["LANDING"], kind: "NEWS" }),
      ],
      input,
    );
    expect(out.map((r) => r.id).sort()).toEqual(["ok", "todos"]);
  });

  it("ordena por prioridade e devolve só o DTO público, no máximo 5", () => {
    const rows = Array.from({ length: 7 }, (_, i) =>
      row({ id: `p${i}`, placements: ["LANDING"], priority: i }),
    );
    const out = selectPublic(rows, input);
    expect(out).toHaveLength(5);
    expect(out[0].id).toBe("p6");
    expect(Object.keys(out[0]).sort()).toEqual([
      "body",
      "couponCode",
      "format",
      "frameHtml",
      "id",
      "imageUrl",
      "linkLabel",
      "linkUrl",
      "title",
    ]);
  });

  it("a imagem sai pela rota pública e o HTML só como documento isolado", () => {
    const [item] = selectPublic(
      [
        row({
          id: "img1",
          placements: ["LANDING"],
          imagePath: "saas/anuncios/x-anuncio.png",
          couponCode: "BF10",
          bodyHtml: "<b>oi</b>",
        }),
      ],
      input,
    );
    expect(item.imageUrl).toBe("/api/public/saas/anuncio-imagem/img1");
    expect(item.couponCode).toBe("BF10");
    expect(item.frameHtml).toContain("Content-Security-Policy");
    expect(JSON.stringify(item)).not.toContain("anuncios/x-anuncio");
  });
});
