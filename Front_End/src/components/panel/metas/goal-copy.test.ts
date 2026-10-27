import { describe, expect, it } from "vitest";
import { achievedText, barPositions, paceText, todayLine } from "./goal-copy";
import { hoursItem, overviewItem, revenueItem } from "./fixtures";

/** O Intl separa "R$" do valor com espaço não separável. */
const plain = (text: string | null | undefined) => text?.replace(/ /g, " ");

describe("textos de meta (GOALS.6)", () => {
  it("(6) hoje: ritmo por dia útil em R$", () => {
    expect(plain(paceText(revenueItem()))).toBe("Hoje: R$ 742/dia útil");
  });

  it("(8)(9) atingida e superada nunca pedem '0 hoje'", () => {
    const ok = overviewItem({ status: "ACHIEVED", percentBps: 10_000 });
    expect(paceText(ok)).toBe("Meta atingida.");
    expect(todayLine(ok)).toEqual({ tone: "done", text: "Meta atingida." });
    const over = overviewItem({ status: "EXCEEDED", percentBps: 11_250 });
    expect(achievedText(over)).toBe("Meta superada em 12%.");
    expect(todayLine(over)?.text).toBe("Meta superada em 12%.");
  });

  it("(10) dia não útil: ritmo a partir do próximo dia útil", () => {
    const item = overviewItem({
      requiredPerDay: {
        state: "FROM_NEXT_COUNTED_DAY",
        perDay: 2,
        perDayTenths: 20,
        days: 5,
        nextCountedDayKey: "2030-03-18",
      },
      today: { state: "NOT_A_COUNTED_DAY", nextCountedDayKey: "2030-03-18" },
    });
    expect(paceText(item)).toBe(
      "Ritmo a partir do próximo dia útil: 2/dia útil",
    );
    expect(todayLine(item)?.tone).toBe("info");
    expect(todayLine(item)?.text).not.toMatch(/gerar|conquistar|0/);
  });

  it("(11) sem dias restantes: diz quanto falta, sem dividir", () => {
    const item = revenueItem({
      requiredPerDay: { state: "NO_DAYS_LEFT", remaining: 520_000 },
      today: { state: "NO_DAYS_LEFT" },
    });
    expect(plain(paceText(item))).toBe(
      "Faltam R$ 5.200 e não há dias úteis restantes neste mês.",
    );
    expect(todayLine(item)?.text).toBe(paceText(item));
  });

  it("(12) contagem fracionária vira ritmo da semana, não ação literal", () => {
    const item = overviewItem({
      requiredPerDay: { state: "OPEN", perDay: 1, perDayTenths: 5, days: 10 },
      today: {
        state: "OPEN",
        target: 1,
        targetTenths: 5,
        done: 0,
        remaining: 1,
      },
      week: { ...overviewItem().week!, target: 3 },
    });
    expect(paceText(item)).toBe(
      "Hoje: 0,5/dia útil · aproximadamente 3 nesta semana",
    );
    const line = todayLine(item)!;
    expect(line.text).toBe(
      "Vendas: 0,5/dia útil · aproximadamente 3 nesta semana",
    );
    expect(line.text).not.toMatch(/conquistar 0|venda 0/);
  });

  it("ações por métrica: leads, propostas, vendas, receita, horas e valor", () => {
    const open = (
      target: number,
      over: { done?: number; remaining?: number } = {},
    ) =>
      ({
        state: "OPEN",
        target,
        targetTenths: target * 10,
        done: over.done ?? 0,
        remaining: over.remaining ?? target,
      }) as const;
    const line = (item: ReturnType<typeof overviewItem>) =>
      plain(todayLine(item)?.text);

    expect(
      line(
        overviewItem({
          metric: "NEW_LEADS",
          label: "Novos leads",
          today: open(7),
        }),
      ),
    ).toBe("gerar 7 novos leads");
    expect(
      line(
        overviewItem({
          metric: "PROPOSALS_SENT",
          label: "Propostas",
          today: open(2, { done: 1, remaining: 1 }),
        }),
      ),
    ).toBe("enviar 1 proposta (já feito hoje: 1)");
    expect(line(overviewItem({ today: open(1) }))).toBe("conquistar 1 venda");
    expect(line(revenueItem({ today: open(85_000) }))).toBe("receber R$ 850");
    expect(line(hoursItem({ today: open(400) }))).toBe(
      "registrar 6h40 faturáveis",
    );
    expect(
      line(
        overviewItem({
          metric: "BILLABLE_VALUE",
          unit: "CENTS",
          label: "Valor",
          today: open(43_000),
        }),
      ),
    ).toBe("gerar R$ 430 em valor faturável");
  });

  it("meta de hoje já cumprida não pede mais nada", () => {
    const line = todayLine(
      overviewItem({
        today: {
          state: "OPEN",
          target: 2,
          targetTenths: 20,
          done: 2,
          remaining: 0,
        },
      }),
    );
    expect(line?.tone).toBe("done");
  });

  it("(4) barra usa só os bps da API, limitados a 0–100", () => {
    expect(
      barPositions(overviewItem({ percentBps: 4000, expectedBps: 5000 })),
    ).toEqual({ filled: 40, expected: 50 });
    expect(
      barPositions(overviewItem({ percentBps: 15_000, expectedBps: null })),
    ).toEqual({ filled: 100, expected: null });
  });
});
