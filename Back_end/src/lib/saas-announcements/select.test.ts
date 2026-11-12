import { describe, expect, it } from "vitest";
import {
  isEligible,
  selectAnnouncements,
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
