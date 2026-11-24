import { describe, expect, it } from "vitest";
import {
  GLOBAL_MIN_DAYS,
  isValidScore,
  pickDueSurvey,
  periodKeyFor,
  type PersonFacts,
} from "./eligibility";

const NOW = new Date("2026-12-10T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const quarterly = {
  id: "q",
  trigger: "QUARTERLY" as const,
  minDaysBetween: 90,
};
const onboarding = {
  id: "o",
  trigger: "AFTER_ONBOARDING" as const,
  minDaysBetween: 30,
};

const base: PersonFacts = {
  accountAgeDays: 40,
  lastAnsweredAt: null,
  answeredPeriods: new Set(),
  onboardingComplete: false,
};

describe("pesquisa devida", () => {
  it("conta nova (menos de 14 dias) não recebe", () => {
    expect(
      pickDueSurvey([quarterly], { ...base, accountAgeDays: 13 }, NOW),
    ).toBeNull();
    expect(
      pickDueSurvey([quarterly], { ...base, accountAgeDays: 14 }, NOW),
    ).toEqual({ surveyId: "q", periodKey: "2026-Q4" });
  });

  it("uma resposta por pessoa e período", () => {
    expect(
      pickDueSurvey(
        [quarterly],
        { ...base, answeredPeriods: new Set(["2026-Q4"]) },
        NOW,
      ),
    ).toBeNull();
    expect(
      pickDueSurvey(
        [quarterly],
        { ...base, answeredPeriods: new Set(["2026-Q3"]) },
        NOW,
      ),
    ).not.toBeNull();
  });

  it("frequência: vale o maior entre o global e o da pesquisa", () => {
    const curta = { ...quarterly, minDaysBetween: 5 };
    const recente = { ...base, lastAnsweredAt: day(GLOBAL_MIN_DAYS - 1) };
    expect(pickDueSurvey([curta], recente, NOW)).toBeNull();
    expect(
      pickDueSurvey(
        [curta],
        { ...base, lastAnsweredAt: day(GLOBAL_MIN_DAYS) },
        NOW,
      ),
    ).not.toBeNull();
    // Pesquisa com intervalo maior que o global manda.
    expect(
      pickDueSurvey([quarterly], { ...base, lastAnsweredAt: day(60) }, NOW),
    ).toBeNull();
  });

  it("pós-onboarding só depois de concluir e tem prioridade sobre o trimestral", () => {
    expect(pickDueSurvey([onboarding], base, NOW)).toBeNull();
    const done = { ...base, onboardingComplete: true };
    expect(pickDueSurvey([quarterly, onboarding], done, NOW)).toEqual({
      surveyId: "o",
      periodKey: "onboarding",
    });
    expect(
      pickDueSurvey(
        [quarterly, onboarding],
        { ...done, answeredPeriods: new Set(["onboarding"]) },
        NOW,
      ),
    ).toEqual({ surveyId: "q", periodKey: "2026-Q4" });
  });

  describe("pós-suporte (058.8)", () => {
    const closed = (daysAgo: number) => ({
      onboardingComplete: true,
      closedSupport: {
        requestId: "req1",
        closedAt: new Date(NOW.getTime() - daysAgo * 86_400_000),
      },
    });
    it("sem chamado fechado, nunca devida", () => {
      expect(
        periodKeyFor("AFTER_SUPPORT", NOW, { onboardingComplete: true }),
      ).toBeNull();
      expect(
        periodKeyFor("AFTER_SUPPORT", NOW, {
          onboardingComplete: true,
          closedSupport: null,
        }),
      ).toBeNull();
    });
    it("chamado fechado há pouco: a chave é o próprio pedido (um chamado, uma pesquisa)", () => {
      expect(periodKeyFor("AFTER_SUPPORT", NOW, closed(2))).toBe(
        "support:req1",
      );
    });
    it("fechamento antigo ou no futuro não pede pesquisa", () => {
      expect(periodKeyFor("AFTER_SUPPORT", NOW, closed(30))).toBeNull();
      expect(periodKeyFor("AFTER_SUPPORT", NOW, closed(-1))).toBeNull();
    });
    it("tem prioridade sobre o trimestral e não repete depois de respondida", () => {
      const support = {
        id: "s",
        trigger: "AFTER_SUPPORT" as const,
        minDaysBetween: 0,
      };
      const quarterly = {
        id: "q",
        trigger: "QUARTERLY" as const,
        minDaysBetween: 0,
      };
      const facts = { ...base, ...closed(1) };
      expect(pickDueSurvey([quarterly, support], facts, NOW)).toEqual({
        surveyId: "s",
        periodKey: "support:req1",
      });
      expect(
        pickDueSurvey(
          [quarterly, support],
          { ...facts, answeredPeriods: new Set(["support:req1"]) },
          NOW,
        ),
      ).toEqual({ surveyId: "q", periodKey: "2026-Q4" });
    });
  });
});

describe("escala da nota", () => {
  it("NPS 0 a 10 e CSAT 1 a 5, só inteiros", () => {
    expect(isValidScore("NPS", 0)).toBe(true);
    expect(isValidScore("NPS", 10)).toBe(true);
    expect(isValidScore("NPS", 11)).toBe(false);
    expect(isValidScore("CSAT", 0)).toBe(false);
    expect(isValidScore("CSAT", 5)).toBe(true);
    expect(isValidScore("CSAT", 6)).toBe(false);
    expect(isValidScore("NPS", 7.5)).toBe(false);
  });
});
