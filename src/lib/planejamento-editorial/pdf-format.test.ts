import { describe, expect, it } from "vitest";
import {
  pluralizePt,
  formatContentCounts,
  buildStrategicNarrative,
  buildContentDescriptionFields,
  buildPlanDocumentFileName,
} from "./pdf-format";
import type { EditorialPlanItemDTO } from "./types";

function makeItem(
  overrides: Partial<EditorialPlanItemDTO> = {},
): EditorialPlanItemDTO {
  return {
    id: "i1",
    planId: "p1",
    clientId: "c1",
    date: "2026-08-10",
    format: "POST_FEED",
    channel: "INSTAGRAM",
    pillar: "Educativo",
    title: "Post",
    hashtags: [],
    isContracted: true,
    status: "RASCUNHO",
    manuallyAdded: false,
    position: 0,
    contentPostId: null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("pluralizePt", () => {
  it("usa singular quando n=1", () => {
    expect(pluralizePt(1, "post", "posts")).toBe("1 post");
    expect(pluralizePt(1, "Story", "Stories")).toBe("1 Story");
  });

  it("usa plural quando n>1", () => {
    expect(pluralizePt(2, "post", "posts")).toBe("2 posts");
    expect(pluralizePt(2, "Story", "Stories")).toBe("2 Stories");
  });

  it("usa plural quando n=0", () => {
    expect(pluralizePt(0, "post", "posts")).toBe("0 posts");
  });
});

describe("formatContentCounts", () => {
  it("calcula contagens por formato a partir dos itens", () => {
    const items = [
      makeItem({ format: "POST_FEED" }),
      makeItem({ format: "POST_FEED" }),
      makeItem({ format: "CARROSSEL" }),
      makeItem({ format: "REELS" }),
      makeItem({ format: "STORY" }),
      makeItem({ format: "STORY" }),
    ];
    const counts = formatContentCounts(items);
    expect(counts.posts).toBe(2);
    expect(counts.carousels).toBe(1);
    expect(counts.reels).toBe(1);
    expect(counts.stories).toBe(2);
    expect(counts.total).toBe(6);
    expect(counts.postsLabel).toBe("2 posts");
    expect(counts.storiesLabel).toBe("2 Stories");
  });

  it("pluraliza corretamente quando cada formato tem exatamente 1 item", () => {
    const items = [
      makeItem({ format: "POST_FEED" }),
      makeItem({ format: "CARROSSEL" }),
      makeItem({ format: "REELS" }),
      makeItem({ format: "STORY" }),
    ];
    const counts = formatContentCounts(items);
    expect(counts.postsLabel).toBe("1 post");
    expect(counts.carouselsLabel).toBe("1 carrossel");
    expect(counts.reelsLabel).toBe("1 Reel");
    expect(counts.storiesLabel).toBe("1 Story");
    expect(counts.summaryLine).toBe("1 post, 1 carrossel, 1 Reel e 1 Story");
  });

  it("lida com lista vazia sem lançar", () => {
    const counts = formatContentCounts([]);
    expect(counts.total).toBe(0);
    expect(counts.summaryLine).toBe(
      "0 posts, 0 carrosséis, 0 Reels e 0 Stories",
    );
  });
});

describe("buildStrategicNarrative", () => {
  it("nunca contém termos internos ('sem ia', 'prompt', 'token')", () => {
    const plan = {
      year: 2026,
      month: 8,
      items: [makeItem({ format: "STORY", objective: "Aumentar engajamento" })],
    };
    const narrative = buildStrategicNarrative(plan, {
      companyName: "Cliente X",
    });
    const lower = narrative.toLowerCase();
    expect(lower).not.toContain("sem ia");
    expect(lower).not.toContain("regras");
    expect(lower).not.toContain("prompt");
    expect(lower).not.toContain("token");
    expect(lower).not.toContain("anthropic");
    expect(lower).not.toContain("claude");
  });

  it("usa as mesmas contagens de formatContentCounts (fonte única)", () => {
    const items = [
      makeItem({ format: "POST_FEED" }),
      makeItem({ format: "POST_FEED" }),
      makeItem({ format: "STORY" }),
    ];
    const plan = { year: 2026, month: 8, items };
    const narrative = buildStrategicNarrative(plan, {
      companyName: "Cliente X",
    });
    const counts = formatContentCounts(items);
    expect(narrative).toContain(counts.summaryLine);
  });

  it("inclui o objetivo quando algum item o carrega", () => {
    const plan = {
      year: 2026,
      month: 8,
      items: [makeItem({ objective: "Gerar mais leads qualificados" })],
    };
    const narrative = buildStrategicNarrative(plan, {
      companyName: "Cliente X",
    });
    expect(narrative).toContain("Gerar mais leads qualificados");
  });

  it("não quebra quando nenhum item tem objetivo", () => {
    const plan = {
      year: 2026,
      month: 8,
      items: [makeItem({ objective: undefined })],
    };
    expect(() =>
      buildStrategicNarrative(plan, { companyName: "Cliente X" }),
    ).not.toThrow();
  });
});

describe("buildContentDescriptionFields", () => {
  const richItem = makeItem({
    channel: "INSTAGRAM",
    pillar: "Educativo",
    objective: "Educar sobre o produto",
    summary: "Resumo do conteúdo",
    captionIdea: "Legenda sugerida",
    cta: "Arraste pra cima",
    hashtags: ["marketing", "dicas"],
    visualDirection: "Fundo claro, tipografia grande",
    assigneeName: "Fulano",
    status: "APROVADO",
    seasonalDateName: "Black Friday",
    isContracted: false,
  });

  it("modo resumido mostra só canal e objetivo", () => {
    const fields = buildContentDescriptionFields(richItem, "resumido");
    const labels = fields.map((f) => f.label);
    expect(labels).toEqual(["Canal", "Objetivo"]);
  });

  it("modo detalhado mostra todos os campos disponíveis no item", () => {
    const fields = buildContentDescriptionFields(richItem, "detalhado");
    const labels = fields.map((f) => f.label);
    expect(labels).toEqual([
      "Canal",
      "Objetivo",
      "Pilar",
      "Descrição",
      "Legenda",
      "Chamada para ação",
      "Hashtags",
      "Orientação visual",
      "Responsável",
      "Status",
      "Data sazonal",
    ]);
  });

  it("detalhado e resumido produzem listas de campos diferentes pro mesmo item", () => {
    const resumido = buildContentDescriptionFields(richItem, "resumido");
    const detalhado = buildContentDescriptionFields(richItem, "detalhado");
    expect(resumido.length).toBeLessThan(detalhado.length);
  });

  it("omite campos opcionais ausentes mesmo no modo detalhado", () => {
    const sparse = makeItem({ channel: "INSTAGRAM", status: "RASCUNHO" });
    const fields = buildContentDescriptionFields(sparse, "detalhado");
    const labels = fields.map((f) => f.label);
    expect(labels).not.toContain("Descrição");
    expect(labels).not.toContain("Legenda");
    expect(labels).not.toContain("Hashtags");
    expect(labels).not.toContain("Data sazonal");
    expect(labels).toContain("Status"); // sempre presente no detalhado
  });

  it("marca data sazonal extra (fora da quota) quando isContracted é false", () => {
    const fields = buildContentDescriptionFields(richItem, "detalhado");
    const seasonal = fields.find((f) => f.label === "Data sazonal");
    expect(seasonal?.value).toContain("extra, fora da quota contratada");
  });
});

describe("buildPlanDocumentFileName", () => {
  it("monta o nome com slug do cliente, mês com zero à esquerda, ano e versão", () => {
    const name = buildPlanDocumentFileName({
      clientName: "G&M Estética",
      year: 2026,
      month: 8,
      version: 3,
    });
    expect(name).toBe("planejamento-editorial-g-m-estetica-08-2026-v3.pdf");
  });

  it("remove acentos e espaços do nome do cliente", () => {
    const name = buildPlanDocumentFileName({
      clientName: "Café & Cia",
      year: 2026,
      month: 1,
      version: 1,
    });
    expect(name).toBe("planejamento-editorial-cafe-cia-01-2026-v1.pdf");
  });

  it("usa fallback quando o nome do cliente vira slug vazio", () => {
    const name = buildPlanDocumentFileName({
      clientName: "***",
      year: 2026,
      month: 12,
      version: 2,
    });
    expect(name).toBe("planejamento-editorial-cliente-12-2026-v2.pdf");
  });
});
