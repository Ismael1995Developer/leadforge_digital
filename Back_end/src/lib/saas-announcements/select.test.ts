import { describe, expect, it } from "vitest";
import {
  isEligible,
  rankAnnouncements,
  selectAnnouncements,
  selectNews,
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
      "format",
      "frameHtml",
      "id",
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
