import { describe, expect, it } from "vitest";
import {
  computeBoltenAccruals,
  monthOfCompetence,
  type AccrualWindow,
} from "./bolten-cost-accrual";
import {
  computeProviderAccruals,
  type ProviderAccrualTool,
  type ProviderEntitlementInput,
} from "./provider-cost-accrual";

const TZ = "America/Sao_Paulo";
const OCT = monthOfCompetence("2026-10"); // 31 dias

const d = (iso: string) => new Date(iso);
/** Meio-dia UTC = 09:00 em São Paulo: o dia local é o da data. */
const day = (n: number) => d(`2026-10-${String(n).padStart(2, "0")}T12:00:00Z`);

const CRM: ProviderAccrualTool = {
  externalAddonId: "a-crm",
  featureKey: "bolten.crm",
  commercialName: "CRM (por usuário)",
  billingMode: "PER_UNIT_MONTHLY",
  unitCostBRL: 20,
};
const AI: ProviderAccrualTool = {
  externalAddonId: "a-ai",
  featureKey: "bolten.ai_agent",
  commercialName: "Agente de IA",
  billingMode: "PER_CLIENT_MONTHLY",
  unitCostBRL: 60,
};

const ent = (
  clientId: string,
  featureKey: string,
  quantity: number,
  startedAt: Date,
  endedAt: Date | null = null,
): ProviderEntitlementInput => ({
  clientId,
  clientName: clientId,
  featureKey,
  quantity,
  startedAt,
  endedAt,
});

const linkedAllMonth = (clientId: string, projectId = `p-${clientId}`) =>
  new Map<string, AccrualWindow[]>([
    [
      clientId,
      [{ startedAt: d("2026-08-01T12:00:00Z"), endedAt: null, projectId }],
    ],
  ]);

describe("computeProviderAccruals — perfil do Bolten (golden em memória)", () => {
  it("reproduz o golden centavo a centavo (mesmos números do 5B.0)", () => {
    const links = new Map<string, AccrualWindow[]>([
      [
        "Alfa",
        [
          {
            startedAt: d("2026-08-01T12:00:00Z"),
            endedAt: null,
            projectId: "pA",
            estimated: true,
          },
        ],
      ],
      [
        "Beta",
        [
          {
            startedAt: d("2026-10-15T15:00:00Z"),
            endedAt: null,
            projectId: "pB",
            estimated: false,
          },
        ],
      ],
    ]);
    const offs = new Map<string, AccrualWindow[]>([
      [
        "Alfa",
        [
          {
            startedAt: d("2026-10-10T15:00:00Z"),
            endedAt: d("2026-10-20T15:00:00Z"),
            projectId: "pA",
          },
        ],
      ],
    ]);
    const entitlements = [
      ent("Alfa", "bolten.crm", 3, d("2026-08-01T12:00:00Z")),
      ent("Alfa", "bolten.ai_agent", 1, d("2026-08-01T12:00:00Z")),
      ent("Alfa", "bolten.ai_agent", 1, d("2026-08-01T12:00:00Z")),
      ent("Beta", "bolten.ai_agent", 1, d("2026-10-05T12:00:00Z")),
      ent(
        "Beta",
        "bolten.crm",
        2,
        d("2026-10-01T12:00:00Z"),
        d("2026-10-25T12:00:00Z"),
      ),
      ent("Gama", "bolten.crm", 1, d("2026-08-01T12:00:00Z")),
    ];
    const generic = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [CRM, AI],
      entitlements,
      linkWindowsByClient: links,
      offWindowsByClient: offs,
      offDaysBillable: false,
    });
    expect(
      generic.lines.map((l) => [
        l.clientId,
        l.featureKey,
        l.unitDays,
        l.activeDays,
        l.offDays,
        l.forecastAmount,
        l.linkEstimated,
        l.trialDays,
      ]),
    ).toEqual([
      ["Alfa", "bolten.ai_agent", 21, 21, 10, 40.65, true, 0],
      ["Alfa", "bolten.crm", 63, 21, 10, 40.65, true, 0],
      ["Beta", "bolten.ai_agent", 17, 17, 0, 32.9, false, 0],
      ["Beta", "bolten.crm", 20, 10, 0, 12.9, false, 0],
    ]);
    expect(generic.overhead).toEqual([]);

    // O invólucro do Bolten devolve exatamente o formato antigo.
    const bolten = computeBoltenAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [
        { ...CRM, billingMode: "PER_UNIT_MONTHLY" },
        { ...AI, billingMode: "PER_CLIENT_MONTHLY" },
      ],
      entitlements,
      linkWindowsByClient: links,
      offWindowsByClient: offs,
    });
    // Mesmos campos e valores; os novos (teste/teto) ficam só no genérico.
    expect(bolten).toEqual(
      generic.lines.map((line) =>
        expect.objectContaining({
          clientId: line.clientId,
          externalAddonId: line.externalAddonId,
          unitDays: line.unitDays,
          activeDays: line.activeDays,
          offDays: line.offDays,
          forecastAmount: line.forecastAmount,
          linkEstimated: line.linkEstimated,
        }),
      ),
    );
    for (const line of bolten) {
      expect(Object.keys(line)).not.toContain("trialDays");
    }
  });
});

describe("computeProviderAccruals — dia desligado", () => {
  const offs = new Map<string, AccrualWindow[]>([
    ["c1", [{ startedAt: day(11), endedAt: day(21), projectId: "p-c1" }]],
  ]);
  const base = {
    month: OCT,
    timeZone: TZ,
    tools: [AI],
    entitlements: [ent("c1", "bolten.ai_agent", 1, d("2026-08-01T12:00:00Z"))],
    linkWindowsByClient: linkedAllMonth("c1"),
    offWindowsByClient: offs,
  };

  it("offDaysBillable=false: dia OFF não custa, mas é contado", () => {
    const [line] = computeProviderAccruals({
      ...base,
      offDaysBillable: false,
    }).lines;
    expect(line).toMatchObject({ activeDays: 21, offDays: 10, unitDays: 21 });
    expect(line.forecastAmount).toBe(40.65); // 60 × 21 ÷ 31
  });

  it("offDaysBillable=true (Postiz): dia OFF continua custando", () => {
    const [line] = computeProviderAccruals({
      ...base,
      offDaysBillable: true,
    }).lines;
    expect(line).toMatchObject({ activeDays: 31, offDays: 10, unitDays: 31 });
    expect(line.forecastAmount).toBe(60);
  });
});

describe("computeProviderAccruals — teste grátis (entra no custo, marcado)", () => {
  it("sem entitlement: o teste dá o direito e as unidades; nada é escondido", () => {
    const { lines } = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [CRM],
      entitlements: [],
      trials: [ent("c1", "bolten.crm", 2, day(1), day(8))], // dias 1..7
      linkWindowsByClient: linkedAllMonth("c1"),
      offWindowsByClient: new Map(),
      offDaysBillable: false,
    });
    expect(lines).toHaveLength(1);
    // 2 × 7 = 14 unidades·dia → 20 × 14 ÷ 31 = 9,03
    expect(lines[0]).toMatchObject({
      activeDays: 7,
      unitDays: 14,
      trialDays: 7,
      forecastAmount: 9.03,
      trialAmount: 9.03,
    });
  });

  it("teste convertido no meio do mês: unidades do entitlement, sem contar duas vezes", () => {
    const { lines } = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [CRM],
      // Teste 1..10 com 2 usuários; contrato a partir do dia 8 com 3.
      trials: [ent("c1", "bolten.crm", 2, day(1), day(11))],
      entitlements: [ent("c1", "bolten.crm", 3, day(8))],
      linkWindowsByClient: linkedAllMonth("c1"),
      offWindowsByClient: new Map(),
      offDaysBillable: false,
    });
    // Dias 1..7: 2 (teste) = 14 · dias 8..31: 3 = 72 → 86 unidades·dia
    expect(lines[0]).toMatchObject({
      activeDays: 31,
      unitDays: 86,
      trialDays: 10,
      // teste: 7×2 + 3×3 (8..10 com entitlement) = 23 → 20 × 23 ÷ 31 = 14,84
      trialAmount: 14.84,
      forecastAmount: 55.48, // 20 × 86 ÷ 31
    });
  });

  it("sem conta vinculada, o teste não gera custo", () => {
    const { lines } = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [CRM],
      entitlements: [],
      trials: [ent("c1", "bolten.crm", 2, day(1), day(8))],
      linkWindowsByClient: new Map(),
      offWindowsByClient: new Map(),
      offDaysBillable: false,
    });
    expect(lines).toEqual([]);
  });
});

describe("computeProviderAccruals — capacidade e fixo (overhead)", () => {
  // Plano Pro: US$ 49 × 3,00 = R$ 147,00 para 30 canais → R$ 4,90 por canal.
  const POSTIZ: ProviderAccrualTool = {
    externalAddonId: "a-postiz",
    featureKey: "social.publishing",
    commercialName: "Publicação social",
    billingMode: "MONTHLY_FIXED_WITH_CAPACITY",
    unitCostBRL: 4.9,
    planMonthlyBRL: 147,
    capacityUnits: 30,
    active: true,
  };

  it("rateia só a capacidade usada; a ociosa fica como overhead", () => {
    const links = new Map<string, AccrualWindow[]>([
      [
        "c1",
        [
          {
            startedAt: d("2026-08-01T12:00:00Z"),
            endedAt: null,
            projectId: "g1",
          },
        ],
      ],
      [
        "c2",
        [
          {
            startedAt: d("2026-08-01T12:00:00Z"),
            endedAt: null,
            projectId: "g2",
          },
        ],
      ],
    ]);
    const { lines, overhead } = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [POSTIZ],
      entitlements: [
        ent("c1", "social.publishing", 3, d("2026-08-01T12:00:00Z")),
        ent("c2", "social.publishing", 2, day(16)),
      ],
      linkWindowsByClient: links,
      offWindowsByClient: new Map(),
      offDaysBillable: true,
    });
    // c1: 4,90 × 3 × 31 ÷ 31 = 14,70 · c2: 4,90 × 2 × 16 ÷ 31 = 5,06
    expect(
      lines.map((l) => [
        l.clientId,
        l.unitDays,
        l.forecastAmount,
        l.capacityUnits,
      ]),
    ).toEqual([
      ["c1", 93, 14.7, 30],
      ["c2", 32, 5.06, 30],
    ]);
    // 147,00 − 19,76 = 127,24 de ociosidade: do provider, de cliente nenhum.
    expect(overhead).toEqual([
      {
        externalAddonId: "a-postiz",
        featureKey: "social.publishing",
        toolName: "Publicação social",
        billingMode: "MONTHLY_FIXED_WITH_CAPACITY",
        reason: "IDLE_CAPACITY",
        amount: 127.24,
        overCapacity: false,
      },
    ]);
  });

  it("uso acima do teto: overhead zero e o excesso sinalizado", () => {
    const { overhead } = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [{ ...POSTIZ, capacityUnits: 2, planMonthlyBRL: 9.8 }],
      entitlements: [
        ent("c1", "social.publishing", 3, d("2026-08-01T12:00:00Z")),
      ],
      linkWindowsByClient: linkedAllMonth("c1"),
      offWindowsByClient: new Map(),
      offDaysBillable: true,
    });
    expect(overhead[0]).toMatchObject({ amount: 0, overCapacity: true });
  });

  it("MONTHLY_FIXED: 100% overhead, nunca rateado por cliente", () => {
    const FIXED: ProviderAccrualTool = {
      externalAddonId: "a-fixed",
      featureKey: "analytics.traffic",
      commercialName: "Analytics",
      billingMode: "MONTHLY_FIXED",
      unitCostBRL: 80,
      planMonthlyBRL: 80,
      active: false,
    };
    const result = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [FIXED],
      entitlements: [
        ent("c1", "analytics.traffic", 1, d("2026-08-01T12:00:00Z")),
      ],
      linkWindowsByClient: linkedAllMonth("c1"),
      offWindowsByClient: new Map(),
      offDaysBillable: false,
    });
    expect(result.lines).toEqual([]);
    expect(result.overhead).toEqual([
      expect.objectContaining({
        reason: "FIXED",
        amount: 80,
        billingMode: "MONTHLY_FIXED",
      }),
    ]);

    // Inativo e sem ninguém usando no mês: não há o que apurar.
    const idle = computeProviderAccruals({
      month: OCT,
      timeZone: TZ,
      tools: [FIXED],
      entitlements: [],
      linkWindowsByClient: new Map(),
      offWindowsByClient: new Map(),
      offDaysBillable: false,
    });
    expect(idle.overhead).toEqual([]);
  });
});
