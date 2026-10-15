import { describe, expect, it } from "vitest";
import {
  allocateRealCost,
  competenceToClose,
  compareForecastToReal,
  computeBoltenAccruals,
  isValidCompetence,
  monthOfCompetence,
  type AccrualEntitlementInput,
  type AccrualToolInput,
  type AccrualWindow,
} from "./bolten-cost-accrual";

const TZ = "America/Sao_Paulo";
const at = (iso: string) => new Date(iso);

const AI: AccrualToolInput = {
  externalAddonId: "addon-ai",
  featureKey: "bolten.ai_agent",
  commercialName: "Agente de IA",
  billingMode: "PER_CLIENT_MONTHLY",
  unitCostBRL: 60,
};
const CRM: AccrualToolInput = {
  externalAddonId: "addon-crm",
  featureKey: "bolten.crm",
  commercialName: "CRM (por usuário)",
  billingMode: "PER_UNIT_MONTHLY",
  unitCostBRL: 20,
};

function entitlement(
  featureKey: string,
  quantity: number,
  startedAt: string,
  endedAt: string | null = null,
  clientId = "c1",
): AccrualEntitlementInput {
  return {
    clientId,
    clientName: `Cliente ${clientId}`,
    featureKey,
    quantity,
    startedAt: at(startedAt),
    endedAt: endedAt ? at(endedAt) : null,
  };
}

const linkedAlways = (clientId = "c1") =>
  new Map<string, AccrualWindow[]>([
    [clientId, [{ startedAt: at("2020-01-01T00:00:00Z"), endedAt: null }]],
  ]);

function run(input: {
  competence: string;
  tools?: AccrualToolInput[];
  entitlements: AccrualEntitlementInput[];
  links?: Map<string, AccrualWindow[]>;
  off?: Map<string, AccrualWindow[]>;
}) {
  return computeBoltenAccruals({
    month: monthOfCompetence(input.competence),
    timeZone: TZ,
    tools: input.tools ?? [AI, CRM],
    entitlements: input.entitlements,
    linkWindowsByClient: input.links ?? linkedAlways(),
    offWindowsByClient: input.off ?? new Map(),
  });
}

describe("competência", () => {
  it("valida o formato e calcula os dias do mês", () => {
    expect(isValidCompetence("2026-10")).toBe(true);
    expect(isValidCompetence("2026-13")).toBe(false);
    expect(isValidCompetence("2026-1")).toBe(false);
    expect(monthOfCompetence("2026-02").daysInMonth).toBe(28);
    expect(monthOfCompetence("2028-02").daysInMonth).toBe(29);
  });

  it("o fechamento do dia 1º calcula o mês anterior, no fuso da operação", () => {
    // 01/11 00:00 em São Paulo = 03:00Z → fecha outubro.
    expect(competenceToClose(at("2026-11-01T03:00:00Z"), TZ)).toBe("2026-10");
    // 31/10 23:59 em São Paulo ainda é outubro → fecha setembro.
    expect(competenceToClose(at("2026-11-01T02:59:00Z"), TZ)).toBe("2026-09");
    expect(competenceToClose(at("2027-01-01T12:00:00Z"), TZ)).toBe("2026-12");
  });
});

describe("pró-rata", () => {
  it("mês cheio: o custo mensal por inteiro", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [entitlement("bolten.ai_agent", 1, "2026-09-01T12:00:00Z")],
    });
    expect(line).toMatchObject({
      activeDays: 31,
      offDays: 0,
      unitDays: 31,
      unitCostSnapshot: 60,
      forecastAmount: 60,
    });
  });

  it("começa no meio do mês: o dia de início conta", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [entitlement("bolten.ai_agent", 1, "2026-10-11T15:00:00Z")],
    });
    expect(line.activeDays).toBe(21);
    expect(line.forecastAmount).toBe(40.65);
  });

  it("termina no meio do mês: o dia de término NÃO conta", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [
        entitlement(
          "bolten.ai_agent",
          1,
          "2026-09-01T12:00:00Z",
          "2026-10-11T15:00:00Z",
        ),
      ],
    });
    expect(line.activeDays).toBe(10);
    expect(line.forecastAmount).toBe(19.35);
  });

  it("fevereiro de 28 e de 29 dias", () => {
    const common = [entitlement("bolten.ai_agent", 1, "2026-01-01T12:00:00Z")];
    const [comum] = run({ competence: "2027-02", entitlements: common });
    const [bissexto] = run({ competence: "2028-02", entitlements: common });
    expect(comum).toMatchObject({ daysInMonth: 28, activeDays: 28 });
    expect(bissexto).toMatchObject({ daysInMonth: 29, activeDays: 29 });
    expect(comum.forecastAmount).toBe(60);
    expect(bissexto.forecastAmount).toBe(60);
  });

  it("dia local, não o do servidor (UTC): 01/11 02:00Z ainda é 31/10 em SP", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [entitlement("bolten.ai_agent", 1, "2026-11-01T02:00:00Z")],
    });
    // Começou às 23h de 31/10 (SP): conta 1 dia em outubro.
    expect(line.activeDays).toBe(1);
  });
});

describe("CRM por usuário e ferramentas por projeto", () => {
  it("CRM soma a quantidade por dia, inclusive de origens diferentes", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [
        entitlement("bolten.crm", 3, "2026-09-01T12:00:00Z"),
        // 2 usuários a mais só a partir do dia 16.
        entitlement("bolten.crm", 2, "2026-10-16T12:00:00Z"),
      ],
    });
    // 3×31 + 2×16 = 125 usuários-dia × R$20 ÷ 31
    expect(line.unitDays).toBe(125);
    expect(line.forecastAmount).toBe(80.65);
    expect(line.activeDays).toBe(31);
  });

  it("ferramenta por projeto conta uma vez, mesmo com combo + avulso sobrepostos", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [
        entitlement("bolten.ai_agent", 1, "2026-09-01T12:00:00Z"),
        entitlement("bolten.ai_agent", 1, "2026-10-10T12:00:00Z"),
      ],
    });
    expect(line.unitDays).toBe(31);
    expect(line.forecastAmount).toBe(60);
  });

  it("ferramenta fora do catálogo é ignorada", () => {
    expect(
      run({
        competence: "2026-10",
        entitlements: [entitlement("postiz.cloud", 1, "2026-09-01T12:00:00Z")],
      }),
    ).toEqual([]);
  });
});

describe("períodos OFF da Bolten", () => {
  const ent = [entitlement("bolten.ai_agent", 1, "2026-01-01T12:00:00Z")];

  it("desativado no dia 10 e reativado no dia 20: o dia 10 é OFF, o 20 volta a contar", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: ent,
      off: new Map([
        [
          "c1",
          [
            {
              startedAt: at("2026-10-10T15:00:00Z"),
              endedAt: at("2026-10-20T15:00:00Z"),
            },
          ],
        ],
      ]),
    });
    expect(line.offDays).toBe(10); // dias 10..19
    expect(line.activeDays).toBe(21);
    expect(line.forecastAmount).toBe(40.65);
  });

  it("desligado e não religado: OFF até o fim do mês", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: ent,
      off: new Map([
        ["c1", [{ startedAt: at("2026-10-26T15:00:00Z"), endedAt: null }]],
      ]),
    });
    expect(line.offDays).toBe(6);
    expect(line.activeDays).toBe(25);
  });

  it("OFF que começou antes do mês e termina dentro dele", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: ent,
      off: new Map([
        [
          "c1",
          [
            {
              startedAt: at("2026-09-15T15:00:00Z"),
              endedAt: at("2026-10-06T15:00:00Z"),
            },
          ],
        ],
      ]),
    });
    expect(line.offDays).toBe(5);
    expect(line.activeDays).toBe(26);
  });

  it("o dia local da ação vale (23h em SP ainda é o dia anterior em UTC+0 do dia seguinte)", () => {
    // 2026-10-11T02:30Z = 10/10 23:30 em SP → o dia 10 já é OFF.
    const [line] = run({
      competence: "2026-10",
      entitlements: ent,
      off: new Map([
        [
          "c1",
          [
            {
              startedAt: at("2026-10-11T02:30:00Z"),
              endedAt: at("2026-10-12T15:00:00Z"),
            },
          ],
        ],
      ]),
    });
    expect(line.offDays).toBe(2); // 10 e 11
  });

  it("OFF não afeta cliente sem a ação", () => {
    const lines = run({
      competence: "2026-10",
      entitlements: [
        ...ent,
        entitlement("bolten.ai_agent", 1, "2026-01-01T12:00:00Z", null, "c2"),
      ],
      links: new Map([...linkedAlways("c1"), ...linkedAlways("c2")]),
      off: new Map([
        ["c1", [{ startedAt: at("2026-10-01T15:00:00Z"), endedAt: null }]],
      ]),
    });
    const byClient = Object.fromEntries(lines.map((l) => [l.clientId, l]));
    expect(byClient.c1).toMatchObject({ activeDays: 0, forecastAmount: 0 });
    expect(byClient.c2).toMatchObject({ activeDays: 31, forecastAmount: 60 });
  });
});

describe("vínculo Bolten", () => {
  it("sem vínculo no mês, não há custo", () => {
    expect(
      run({
        competence: "2026-10",
        entitlements: [
          entitlement("bolten.ai_agent", 1, "2026-01-01T12:00:00Z"),
        ],
        links: new Map(),
      }),
    ).toEqual([]);
  });

  it("vínculo que começou no meio do mês limita os dias", () => {
    const [line] = run({
      competence: "2026-10",
      entitlements: [entitlement("bolten.ai_agent", 1, "2026-01-01T12:00:00Z")],
      links: new Map([
        ["c1", [{ startedAt: at("2026-10-21T15:00:00Z"), endedAt: null }]],
      ]),
    });
    expect(line.activeDays).toBe(11);
  });
});

describe("allocateRealCost — rateio exato em centavos", () => {
  const sum = (m: Map<string, number>) =>
    [...m.values()].reduce((a, b) => a + b, 0);

  it("proporcional ao previsto e a soma bate com o real", () => {
    const shares = allocateRealCost(10_000, [
      { key: "a", weightCents: 6000 },
      { key: "b", weightCents: 3000 },
      { key: "c", weightCents: 1000 },
    ]);
    expect(shares.get("a")).toBe(6000);
    expect(shares.get("b")).toBe(3000);
    expect(shares.get("c")).toBe(1000);
    expect(sum(shares)).toBe(10_000);
  });

  it("centavos que sobram vão aos maiores restos; empate pela chave", () => {
    // 100 centavos em 3 pesos iguais: 33,33,33 + 1 → para a chave "a".
    const shares = allocateRealCost(100, [
      { key: "c", weightCents: 100 },
      { key: "a", weightCents: 100 },
      { key: "b", weightCents: 100 },
    ]);
    expect(shares.get("a")).toBe(34);
    expect(shares.get("b")).toBe(33);
    expect(shares.get("c")).toBe(33);
    expect(sum(shares)).toBe(100);
  });

  it("sempre soma exatamente o real, em muitos casos", () => {
    for (let total = 0; total < 400; total += 7) {
      const weights = [
        { key: "w1", weightCents: 1234 },
        { key: "w2", weightCents: 777 },
        { key: "w3", weightCents: 1 },
        { key: "w4", weightCents: 4055 },
      ];
      expect(sum(allocateRealCost(total, weights))).toBe(total);
    }
  });

  it("é determinística (mesma entrada, mesma saída, qualquer ordem)", () => {
    const a = allocateRealCost(1001, [
      { key: "x", weightCents: 333 },
      { key: "y", weightCents: 333 },
      { key: "z", weightCents: 333 },
    ]);
    const b = allocateRealCost(1001, [
      { key: "z", weightCents: 333 },
      { key: "x", weightCents: 333 },
      { key: "y", weightCents: 333 },
    ]);
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
  });

  it("previsto zero: divide por igual, sem dividir por zero", () => {
    const shares = allocateRealCost(100, [
      { key: "a", weightCents: 0 },
      { key: "b", weightCents: 0 },
      { key: "c", weightCents: 0 },
    ]);
    expect(sum(shares)).toBe(100);
    expect(shares.get("a")).toBe(34);
  });

  it("sem linhas não há o que alocar; real zero zera tudo", () => {
    expect(allocateRealCost(500, []).size).toBe(0);
    const zero = allocateRealCost(0, [{ key: "a", weightCents: 10 }]);
    expect(zero.get("a")).toBe(0);
  });

  it("recusa total negativo", () => {
    expect(() =>
      allocateRealCost(-1, [{ key: "a", weightCents: 1 }]),
    ).toThrow();
  });
});

describe("compareForecastToReal", () => {
  it("sem real conciliado: real é null (nunca zero)", () => {
    expect(compareForecastToReal(120, null)).toEqual({
      forecastBRL: 120,
      realBRL: null,
      differenceBRL: null,
      differencePercent: null,
    });
  });

  it("com real: diferença em reais e em %", () => {
    expect(compareForecastToReal(100, 110)).toEqual({
      forecastBRL: 100,
      realBRL: 110,
      differenceBRL: 10,
      differencePercent: 10,
    });
  });

  it("previsto zero: % indefinida", () => {
    expect(compareForecastToReal(0, 50).differencePercent).toBeNull();
  });
});
