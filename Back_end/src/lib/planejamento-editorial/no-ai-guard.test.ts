/**
 * Prova de que o fluxo MANUAL_RULES nunca chama nenhum provedor de IA. Duas
 * camadas independentes:
 * 1) estrutural — o próprio código-fonte do motor sem IA (e de tudo que ele
 *    importa) nunca referencia o SDK da Anthropic nem `./ai`;
 * 2) comportamental — mocka o construtor do SDK pra lançar se for
 *    instanciado, roda o motor de ponta a ponta com um caso real, e confirma
 *    que o mock nunca foi chamado (o teste FALHARIA se alguém, no futuro,
 *    acidentalmente importasse `ai.ts` dentro do motor sem IA).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const MockAnthropic = vi.fn(() => {
  throw new Error(
    "Anthropic foi instanciado durante o fluxo MANUAL_RULES — isso não pode acontecer.",
  );
});

vi.mock("@anthropic-ai/sdk", () => ({ default: MockAnthropic }));

describe("guarda estrutural — código-fonte do motor sem IA", () => {
  const MANUAL_ENGINE_FILES = [
    "manual-engine.ts",
    "pillar-allocation.ts",
    "date-scheduling.ts",
    "theme-assignment.ts",
    "manual-types.ts",
    "manual-validation.ts",
  ];

  it.each(MANUAL_ENGINE_FILES)(
    "%s não importa o SDK da Anthropic nem ./ai",
    (file) => {
      const source = fs.readFileSync(path.join(currentDir, file), "utf8");
      // Checa sintaxe real de import/require — não qualquer menção da string
      // (o próprio cabeçalho destes arquivos CITA "@anthropic-ai/sdk" na
      // documentação, de propósito, explicando o que o módulo NUNCA faz).
      expect(source).not.toMatch(
        /(?:import|require)\s*\(?[^)\n]*["']@anthropic-ai\/sdk["']/,
      );
      expect(source).not.toMatch(/from\s+["']\.\/ai["']/);
      expect(source).not.toMatch(/\bfetch\s*\(/); // nenhuma chamada de rede
    },
  );

  it("a rota /gerar-manual (entrada HTTP do fluxo sem IA) não importa ai.ts nem aiConfigured", () => {
    // Fase 11: borda HTTP é o controller Nest (reserva Next removida).
    const routePath = path.join(
      currentDir,
      "../../clientes/clientes-planejamento.controller.ts",
    );
    const source = fs.readFileSync(routePath, "utf8");
    // Checa import real de "@backend/lib/planejamento-editorial/ai" (de onde viria
    // `aiConfigured`) — não qualquer menção da palavra (o cabeçalho do
    // arquivo CITA "aiConfigured()" de propósito, explicando o que a rota
    // nunca faz).
    expect(source).not.toMatch(
      /from\s+["']@backend\/lib\/planejamento-editorial\/ai["']/,
    );
    expect(source).not.toMatch(/\{[^}]*\baiConfigured\b[^}]*\}\s*from/);
    expect(source).toContain("gerar-manual");
  });

  // A trava acima só vale se a regex enxerga o import proibido: ela já passou
  // em branco uma vez, quando o alias mudou de "@/lib" para "@backend/lib".
  it("a regex da trava reconhece o import proibido (não é vacuamente verdadeira)", () => {
    const proibido = `import { aiConfigured } from "@backend/lib/planejamento-editorial/ai";`;
    expect(proibido).toMatch(
      /from\s+["']@backend\/lib\/planejamento-editorial\/ai["']/,
    );
    expect(proibido).toMatch(/\{[^}]*\baiConfigured\b[^}]*\}\s*from/);
  });
});

describe("guarda comportamental — execução real do motor não instancia o SDK", () => {
  it("buildManualPlan completa um plano real sem nunca chamar o construtor da Anthropic", async () => {
    const { buildManualPlan } = await import("./manual-engine");

    const result = buildManualPlan({
      periodo: {
        year: 2026,
        month: 6,
        periodStart: "2026-06-01",
        periodEnd: "2026-06-30",
        channels: ["INSTAGRAM"],
        timezone: "America/Sao_Paulo",
      },
      quotas: {
        posts: 4,
        carousels: 2,
        reels: 2,
        stories: 6,
        storiesMode: "individual",
        source: "manual",
        manuallyAdjusted: false,
      },
      objetivosPilares: {
        objectives: ["Vendas"],
        primaryObjective: "Vendas",
        pillars: [{ pillar: "Comercial", percentage: 100 }],
      },
      temas: {
        themes: [{ id: "t1", text: "Promoção do mês", mandatory: false }],
      },
      datasSazonais: { selections: [], countsTowardQuota: true },
      distribuicao: {
        preferredWeekdays: [],
        avoidedWeekdays: [],
        preferredTimes: [],
        maxPerDay: 2,
        minIntervalPostsDays: 0,
        minIntervalReelsDays: 0,
        allowStoryWithPost: true,
        allowReelWithPost: true,
        evenDistribution: true,
        allowWeekends: true,
        blockedDates: [],
        reservedDates: [],
      },
    });

    expect(result.ok).toBe(true);
    expect(MockAnthropic).not.toHaveBeenCalled();
  });
});
