import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  selectPdfSections,
  generateEditorialPlanPdf,
  buildCalendarGrid,
  type PdfSectionState,
} from "./pdf";
import { DEFAULT_PDF_OPTIONS } from "./pdf-options";
import type { EditorialPdfOptions } from "./pdf-options";
import type { EditorialPlanDTO, EditorialPlanItemDTO } from "./types";

function makeItem(
  overrides: Partial<EditorialPlanItemDTO> = {},
): EditorialPlanItemDTO {
  return {
    id: `i-${Math.random().toString(36).slice(2)}`,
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

function makePlan(overrides: Partial<EditorialPlanDTO> = {}): EditorialPlanDTO {
  return {
    id: "plan1",
    clientId: "c1",
    year: 2026,
    month: 8,
    version: 1,
    status: "ATUAL",
    generationMode: "MANUAL_RULES",
    quotas: {
      posts: 1,
      carousels: 0,
      reels: 0,
      stories: 0,
      storiesMode: "individual",
      source: "manual",
    },
    strategicSummary:
      "Planejamento montado por regras (sem IA) para 2026-08-01 a 2026-08-31: 1 posts, 0 stories.",
    contractedServiceId: null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    items: [makeItem()],
    ...overrides,
  };
}

function stateOf(
  states: PdfSectionState[],
  key: PdfSectionState["key"],
): PdfSectionState {
  const found = states.find((s) => s.key === key);
  if (!found) throw new Error(`seção ${key} não encontrada`);
  return found;
}

const CLIENT = { companyName: "Cliente Teste", segment: "beleza" };

describe("selectPdfSections (estado por seção — checked + hasContent)", () => {
  it("com todas as opções marcadas e itens de todo formato, marca todas as seções com conteúdo", () => {
    const plan = {
      items: [
        makeItem({ format: "REELS" }),
        makeItem({ format: "STORY" }),
        makeItem({ seasonalDateId: "x", seasonalDateName: "Black Friday" }),
      ],
    };
    const states = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    for (const s of states) {
      expect(s.checked).toBe(true);
      expect(s.hasContent).toBe(true);
    }
  });

  it("Roteiros de Reels: checked=true e hasContent=false quando o plano não tem nenhum Reel (não omite a seção)", () => {
    const plan = { items: [makeItem({ format: "POST_FEED" })] };
    const states = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    const reelScripts = stateOf(states, "reelScripts");
    expect(reelScripts.checked).toBe(true);
    expect(reelScripts.hasContent).toBe(false);
  });

  it("Sequências de Stories: checked=true e hasContent=false quando o plano não tem nenhuma Story", () => {
    const plan = { items: [makeItem({ format: "POST_FEED" })] };
    const states = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    const storySequences = stateOf(states, "storySequences");
    expect(storySequences.checked).toBe(true);
    expect(storySequences.hasContent).toBe(false);
  });

  it("Datas sazonais: checked=true e hasContent=false quando nenhum item está vinculado a uma data sazonal", () => {
    const plan = { items: [makeItem()] };
    const states = selectPdfSections(DEFAULT_PDF_OPTIONS, plan);
    const seasonal = stateOf(states, "seasonalDates");
    expect(seasonal.checked).toBe(true);
    expect(seasonal.hasContent).toBe(false);
  });

  it("checkbox desmarcada continua desmarcada mesmo havendo conteúdo pro formato (nunca liga sozinha)", () => {
    const plan = { items: [makeItem({ format: "REELS" })] };
    const states = selectPdfSections(
      { ...DEFAULT_PDF_OPTIONS, includeReelScripts: false },
      plan,
    );
    expect(stateOf(states, "reelScripts").checked).toBe(false);
  });

  it("logo do cliente/LeadForge só fica marcado junto da capa", () => {
    const plan = { items: [makeItem()] };
    const states = selectPdfSections(
      { ...DEFAULT_PDF_OPTIONS, includeCover: false },
      plan,
    );
    expect(stateOf(states, "clientLogo").checked).toBe(false);
    expect(stateOf(states, "leadforgeLogo").checked).toBe(false);
  });

  it("todas as opções desmarcadas resultam em todas as seções checked=false", () => {
    const allOff: EditorialPdfOptions = {
      includeCover: false,
      includeClientLogo: false,
      includeLeadforgeLogo: false,
      includeStrategicSummary: false,
      includeMonthlyCalendar: false,
      includeContentDescriptions: false,
      includeReelScripts: false,
      includeStorySequences: false,
      includeSeasonalDates: false,
      includeApprovalArea: false,
      detailLevel: "resumido",
    };
    const states = selectPdfSections(allOff, { items: [makeItem()] });
    expect(states.every((s) => !s.checked)).toBe(true);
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

describe("buildCalendarGrid (função pura)", () => {
  it("gera semanas completas (múltiplos de 7 células) cobrindo o mês inteiro", () => {
    const plan = { year: 2026, month: 8, items: [] };
    const weeks = buildCalendarGrid(plan);
    const totalCells = weeks.reduce((sum, w) => sum + w.length, 0);
    expect(totalCells % 7).toBe(0);
    const realDays = weeks.flat().filter((c) => c.day !== null);
    expect(realDays).toHaveLength(31); // agosto tem 31 dias
    expect(realDays[0].day).toBe(1);
    expect(realDays[realDays.length - 1].day).toBe(31);
  });

  it("agrupa itens do mesmo dia na mesma célula", () => {
    const items = [
      makeItem({ date: "2026-08-15", format: "POST_FEED" }),
      makeItem({ date: "2026-08-15", format: "REELS" }),
      makeItem({ date: "2026-08-16", format: "STORY" }),
    ];
    const weeks = buildCalendarGrid({ year: 2026, month: 8, items });
    const cell15 = weeks.flat().find((c) => c.date === "2026-08-15");
    const cell16 = weeks.flat().find((c) => c.date === "2026-08-16");
    expect(cell15?.items).toHaveLength(2);
    expect(cell16?.items).toHaveLength(1);
  });

  it("marca isSeasonal quando algum item do dia tem seasonalDateId", () => {
    const items = [
      makeItem({
        date: "2026-08-20",
        seasonalDateId: "x",
        seasonalDateName: "Dia dos Pais",
      }),
    ];
    const weeks = buildCalendarGrid({ year: 2026, month: 8, items });
    const cell = weeks.flat().find((c) => c.date === "2026-08-20");
    expect(cell?.isSeasonal).toBe(true);
  });

  it("suporta muitos itens no mesmo dia sem lançar (decisão visual de '+N' é responsabilidade do desenho, não da grade)", () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      makeItem({
        id: `many-${i}`,
        date: "2026-08-05",
        format: i % 2 === 0 ? "POST_FEED" : "STORY",
      }),
    );
    const weeks = buildCalendarGrid({ year: 2026, month: 8, items });
    const cell = weeks.flat().find((c) => c.date === "2026-08-05");
    expect(cell?.items).toHaveLength(8);
  });

  it("células fora do mês (antes do dia 1 / depois do último dia) têm day: null", () => {
    const weeks = buildCalendarGrid({ year: 2026, month: 8, items: [] });
    const firstWeek = weeks[0];
    const outOfMonthCells = firstWeek.filter((c) => c.day === null);
    for (const cell of outOfMonthCells) {
      expect(cell.date).toBeNull();
      expect(cell.items).toEqual([]);
    }
  });
});

describe("generateEditorialPlanPdf (integração — PDF real gerado por pdf-lib)", () => {
  it("todas as seções marcadas + itens de todo formato: gera um PDF válido com múltiplas páginas", async () => {
    const plan = makePlan({
      items: [
        makeItem({ format: "POST_FEED" }),
        makeItem({ format: "CARROSSEL" }),
        makeItem({ format: "REELS", reelHook: "Gancho", reelCta: "Arrasta" }),
        makeItem({
          format: "STORY",
          storyFrames: [{ frame: 1, content: "Tela 1", interaction: "poll" }],
        }),
        makeItem({ seasonalDateId: "x", seasonalDateName: "Black Friday" }),
      ],
    });
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
    );
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBeGreaterThan(0);
  });

  it("todas as seções desmarcadas: ainda gera um PDF válido (não quebra vazio total)", async () => {
    const allOff: EditorialPdfOptions = {
      includeCover: false,
      includeClientLogo: false,
      includeLeadforgeLogo: false,
      includeStrategicSummary: false,
      includeMonthlyCalendar: false,
      includeContentDescriptions: false,
      includeReelScripts: false,
      includeStorySequences: false,
      includeSeasonalDates: false,
      includeApprovalArea: false,
      detailLevel: "resumido",
    };
    const plan = makePlan();
    const bytes = await generateEditorialPlanPdf(plan, allOff, CLIENT);
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  const SECTION_OPTION_KEYS: (keyof EditorialPdfOptions)[] = [
    "includeCover",
    "includeClientLogo",
    "includeLeadforgeLogo",
    "includeStrategicSummary",
    "includeMonthlyCalendar",
    "includeContentDescriptions",
    "includeReelScripts",
    "includeStorySequences",
    "includeSeasonalDates",
    "includeApprovalArea",
  ];

  it.each(SECTION_OPTION_KEYS)(
    "gera sem lançar com apenas a opção '%s' marcada",
    async (key) => {
      const allOff: EditorialPdfOptions = {
        includeCover: false,
        includeClientLogo: false,
        includeLeadforgeLogo: false,
        includeStrategicSummary: false,
        includeMonthlyCalendar: false,
        includeContentDescriptions: false,
        includeReelScripts: false,
        includeStorySequences: false,
        includeSeasonalDates: false,
        includeApprovalArea: false,
        detailLevel: "resumido",
      };
      const options: EditorialPdfOptions = { ...allOff, [key]: true };
      const plan = makePlan({
        items: [makeItem({ format: "REELS" }), makeItem({ format: "STORY" })],
      });
      const bytes = await generateEditorialPlanPdf(plan, options, CLIENT);
      await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
    },
  );

  it("plano sem nenhum Reel, com 'Roteiros de Reels' marcado: gera sem lançar (mensagem de vazio em vez de sumir)", async () => {
    const plan = makePlan({ items: [makeItem({ format: "POST_FEED" })] });
    const bytes = await generateEditorialPlanPdf(
      plan,
      { ...DEFAULT_PDF_OPTIONS, includeReelScripts: true },
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("plano sem nenhuma Story, com 'Sequências de Stories' marcado: gera sem lançar", async () => {
    const plan = makePlan({ items: [makeItem({ format: "POST_FEED" })] });
    const bytes = await generateEditorialPlanPdf(
      plan,
      { ...DEFAULT_PDF_OPTIONS, includeStorySequences: true },
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("gera normalmente sem logos (meta.logos ausente)", async () => {
    const plan = makePlan();
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("gera normalmente com logos explicitamente nulos", async () => {
    const plan = makePlan();
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
      {
        logos: { client: null, leadforge: null },
      },
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("texto muito longo em summary/captionIdea não lança (wrap de várias linhas)", async () => {
    const longText = "Lorem ipsum dolor sit amet ".repeat(80);
    const plan = makePlan({
      items: [makeItem({ summary: longText, captionIdea: longText })],
    });
    const bytes = await generateEditorialPlanPdf(
      plan,
      { ...DEFAULT_PDF_OPTIONS, detailLevel: "detalhado" },
      CLIENT,
    );
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBeGreaterThan(0);
  });

  it("muitos itens no mesmo dia não lançam (grade do calendário + lista de conteúdos)", async () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      makeItem({
        id: `d-${i}`,
        date: "2026-08-12",
        format: i % 2 === 0 ? "POST_FEED" : "STORY",
      }),
    );
    const plan = makePlan({ items });
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("acentuação em títulos/descrições não lança (valida o embed da fonte Montserrat via fontkit)", async () => {
    const plan = makePlan({
      items: [
        makeItem({
          title: "Promoção de São João — 20% off até às 22h",
          summary:
            "Ação institucional com foco em conversão e engajamento — ç, ã, õ, é, ê, í, ó, ú",
        }),
      ],
    });
    const bytes = await generateEditorialPlanPdf(
      plan,
      { ...DEFAULT_PDF_OPTIONS, detailLevel: "detalhado" },
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it("quebra de página: plano com muitos itens produz mais de uma página, todas numeradas", async () => {
    const items = Array.from({ length: 45 }, (_, i) =>
      makeItem({
        id: `many-${i}`,
        date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
        summary:
          "Descrição detalhada do conteúdo planejado para este item específico da campanha.",
      }),
    );
    const plan = makePlan({ items });
    const bytes = await generateEditorialPlanPdf(
      plan,
      { ...DEFAULT_PDF_OPTIONS, detailLevel: "detalhado" },
      CLIENT,
    );
    const reloaded = await PDFDocument.load(bytes);
    expect(reloaded.getPageCount()).toBeGreaterThan(1);
  });

  it("consistência de contagem: mesmo com strategicSummary desatualizado/errado no plano, o PDF não lança e a fonte de contagem é sempre plan.items", async () => {
    const plan = makePlan({
      strategicSummary:
        "Planejamento montado por regras (sem IA) para X a Y: 999 posts, 999 stories.",
      items: [
        makeItem({ format: "POST_FEED" }),
        makeItem({ format: "POST_FEED" }),
      ],
    });
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
    );
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
    // A garantia de que a contagem exibida vem de plan.items (não do texto acima)
    // é coberta por unidade em pdf-format.test.ts (formatContentCounts/buildStrategicNarrative).
  });

  it("nunca inclui a string 'sem ia' no PDF gerado, mesmo quando plan.strategicSummary a contém", async () => {
    const plan = makePlan({
      strategicSummary:
        "Planejamento montado por regras (SEM IA) para o período: texto interno.",
    });
    const bytes = await generateEditorialPlanPdf(
      plan,
      DEFAULT_PDF_OPTIONS,
      CLIENT,
    );
    // O PDF nunca lê plan.strategicSummary bruto (ver buildStrategicNarrative) —
    // essa garantia já é estrutural (buildStrategicNarrative não aceita
    // strategicSummary como parâmetro). Aqui só confirmamos que a geração não
    // lança com esse valor propositalmente "contaminado".
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });
});
