import { describe, expect, it } from "vitest";
import { selectPdfSections } from "./pdf";
import { DEFAULT_PDF_OPTIONS } from "./pdf-options";
import type { EditorialPlanDTO } from "./types";

function makeItem(
  overrides: Partial<EditorialPlanDTO["items"][number]> = {},
): EditorialPlanDTO["items"][number] {
  return {
    id: "i1",
    planId: "p1",
    clientId: "c1",
    date: "2026-05-10",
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
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("selectPdfSections (cenário 14 — geração de PDF)", () => {
  it("com todas as opções marcadas e itens de todo formato, inclui todas as seções", () => {
    const plan = {
      items: [
        makeItem({ format: "REELS" }),
        makeItem({ format: "STORY" }),
        makeItem({ seasonalDateId: "x", seasonalDateName: "Black Friday" }),
      ],
    };
    const sections = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);

    expect(sections).toEqual(
      expect.arrayContaining([
        "cover",
        "clientLogo",
        "leadforgeLogo",
        "strategicSummary",
        "monthlyCalendar",
        "contentDescriptions",
        "reelScripts",
        "storySequences",
        "seasonalDates",
        "approvalArea",
      ]),
    );
  });

  it("omite roteiro de Reels quando o plano não tem nenhum Reel (evita seção vazia)", () => {
    const plan = { items: [makeItem({ format: "POST_FEED" })] };
    const sections = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    expect(sections).not.toContain("reelScripts");
  });

  it("omite sequência de Stories quando o plano não tem nenhum Story", () => {
    const plan = { items: [makeItem({ format: "POST_FEED" })] };
    const sections = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    expect(sections).not.toContain("storySequences");
  });

  it("omite datas sazonais quando nenhum item está vinculado a uma", () => {
    const plan = { items: [makeItem()] };
    const sections = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    expect(sections).not.toContain("seasonalDates");
  });

  it("respeita checkboxes desmarcadas mesmo havendo conteúdo pro formato", () => {
    const plan = { items: [makeItem({ format: "REELS" })] };
    const sections = selectPdfSections(
      { ...DEFAULT_PDF_OPTIONS, includeReelScripts: false },
      plan,
    );
    expect(sections).not.toContain("reelScripts");
  });

  it("logo do cliente/LeadForge só entra junto da capa", () => {
    const plan = { items: [makeItem()] };
    const sections = selectPdfSections(
      { ...DEFAULT_PDF_OPTIONS, includeCover: false },
      plan,
    );
    expect(sections).not.toContain("clientLogo");
    expect(sections).not.toContain("leadforgeLogo");
  });

  it("EditorialPdfOptions nunca expõe uma opção de custo interno, prompt ou token", () => {
    const forbidden = [
      "cost",
      "custo",
      "prompt",
      "token",
      "internal",
      "interno",
    ];
    const keys = Object.keys(DEFAULT_PDF_OPTIONS).map((k) => k.toLowerCase());
    for (const word of forbidden) {
      expect(keys.some((k) => k.includes(word))).toBe(false);
    }
  });
});
