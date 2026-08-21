/**
 * Testes puros da apuração financeira (Fase 9.3B) — sem runtime/Postgres.
 * Cobre os itens de teste obrigatórios #6 (parcial — ausência de taxa),
 * #7-10 (cálculo em centavos, hora extra, sem multiplier, arredondamento).
 */
import { describe, it, expect } from "vitest";
import { valuateEntry } from "./valuation";

describe("valuateEntry — hora normal (Fase 9.3B item 7)", () => {
  it("1h (3600s) a R$ 35,00/h (3500 centavos) → 3500 centavos de custo", () => {
    const v = valuateEntry({
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
      laborRateCents: 3500,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    expect(v.laborCostCents).toBe(3500);
    expect(v.regularSeconds).toBe(3600);
    expect(v.overtimeSeconds).toBe(0);
    expect(v.unclassifiedSeconds).toBe(0);
  });

  it("30min (1800s) a R$ 60,00/h (6000 centavos) → 3000 centavos", () => {
    const v = valuateEntry({
      seconds: 1800,
      regularSeconds: 1800,
      overtimeSeconds: 0,
      laborRateCents: 6000,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    expect(v.laborCostCents).toBe(3000);
  });

  it("faturável segue a mesma fórmula, taxa própria — nunca reaproveita a de custo", () => {
    const v = valuateEntry({
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
      laborRateCents: 3500,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: 12000,
    });

    expect(v.laborCostCents).toBe(3500);
    expect(v.billableAmountCents).toBe(12000);
    expect(v.grossMarginCents).toBe(12000 - 3500);
  });
});

describe("valuateEntry — hora extra 1,5x configurada (Fase 9.3B item 8)", () => {
  it("2h regular + 1h overtime a R$ 40,00/h com multiplier 1,5x (15000 bps)", () => {
    const v = valuateEntry({
      seconds: 3 * 3600,
      regularSeconds: 2 * 3600,
      overtimeSeconds: 1 * 3600,
      laborRateCents: 4000,
      overtimeMultiplierBasisPoints: 15000,
      billableRateCents: null,
    });

    // regular: 2 * 4000 = 8000; overtime: 1h a 4000*1.5=6000 → 6000
    expect(v.laborCostCents).toBe(8000 + 6000);
    expect(v.overtimeMultiplier).toBe(1.5);
  });

  it("multiplier 2x (20000 bps) dobra só a parcela overtime", () => {
    const v = valuateEntry({
      seconds: 2 * 3600,
      regularSeconds: 1 * 3600,
      overtimeSeconds: 1 * 3600,
      laborRateCents: 5000,
      overtimeMultiplierBasisPoints: 20000,
      billableRateCents: null,
    });

    // regular: 5000; overtime: 1h a 10000 → 10000
    expect(v.laborCostCents).toBe(5000 + 10000);
    expect(v.overtimeMultiplier).toBe(2);
  });

  it("faturável NUNCA recebe o multiplier — BillableRate não tem esse conceito", () => {
    const v = valuateEntry({
      seconds: 2 * 3600,
      regularSeconds: 1 * 3600,
      overtimeSeconds: 1 * 3600,
      laborRateCents: 5000,
      overtimeMultiplierBasisPoints: 20000,
      billableRateCents: 10000,
    });

    // 2h no total, taxa faturável fixa de 10000/h → 20000, sem multiplicar.
    expect(v.billableAmountCents).toBe(20000);
  });
});

describe("valuateEntry — sem multiplier não inventa adicional (Fase 9.3B item 9)", () => {
  it("overtimeMultiplierBasisPoints null → hora extra custa igual à normal", () => {
    const v = valuateEntry({
      seconds: 2 * 3600,
      regularSeconds: 1 * 3600,
      overtimeSeconds: 1 * 3600,
      laborRateCents: 5000,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    expect(v.laborCostCents).toBe(5000 + 5000); // sem adicional
    expect(v.overtimeMultiplier).toBeNull();
  });
});

describe("valuateEntry — arredondamento determinístico por entry (Fase 9.3B item 10)", () => {
  it("segundos que não dividem exato por 3600 arredondam de forma estável e repetível", () => {
    const input = {
      seconds: 100,
      regularSeconds: 100,
      overtimeSeconds: 0,
      laborRateCents: 3333, // gera fração de centavo
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    };

    const a = valuateEntry(input);
    const b = valuateEntry(input);
    const c = valuateEntry(input);

    // 100 * 3333 / 3600 = 92.58333... → 93 (Math.round)
    expect(a.laborCostCents).toBe(93);
    expect(a.laborCostCents).toBe(b.laborCostCents);
    expect(a.laborCostCents).toBe(c.laborCostCents);
  });

  it("nunca passa por hora decimal — soma de 2 entries pequenas bate com a fórmula em segundos direto", () => {
    const rateCents = 4321;
    const e1 = valuateEntry({
      seconds: 1000,
      regularSeconds: 1000,
      overtimeSeconds: 0,
      laborRateCents: rateCents,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });
    const e2 = valuateEntry({
      seconds: 2000,
      regularSeconds: 2000,
      overtimeSeconds: 0,
      laborRateCents: rateCents,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    expect(e1.laborCostCents).toBe(Math.round((1000 * rateCents) / 3600));
    expect(e2.laborCostCents).toBe(Math.round((2000 * rateCents) / 3600));
  });
});

describe("valuateEntry — ausência de taxa retorna null (Fase 9.3B item 6, parte pura)", () => {
  it("laborRateCents null → laborCostCents null (nunca 0 fingindo custo zero)", () => {
    const v = valuateEntry({
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
      laborRateCents: null,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    expect(v.laborCostCents).toBeNull();
    expect(v.billableAmountCents).toBeNull();
    expect(v.grossMarginCents).toBeNull();
  });

  it("só billableRateCents presente → billableAmountCents calculado, laborCostCents e margem continuam null", () => {
    const v = valuateEntry({
      seconds: 3600,
      regularSeconds: 3600,
      overtimeSeconds: 0,
      laborRateCents: null,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: 9000,
    });

    expect(v.laborCostCents).toBeNull();
    expect(v.billableAmountCents).toBe(9000);
    expect(v.grossMarginCents).toBeNull(); // precisa dos DOIS lados pra calcular margem
  });
});

describe("valuateEntry — não classificado nunca vira custo/faturável inventado", () => {
  it("regularSeconds/overtimeSeconds nulos → tudo vai pra unclassifiedSeconds, custo/faturável ficam 0 (nada classificado pra valorar)", () => {
    const v = valuateEntry({
      seconds: 1800,
      regularSeconds: null,
      overtimeSeconds: null,
      laborRateCents: 5000,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: 9000,
    });

    expect(v.unclassifiedSeconds).toBe(1800);
    expect(v.regularSeconds).toBe(0);
    expect(v.overtimeSeconds).toBe(0);
    expect(v.laborCostCents).toBe(0); // taxa existe, mas não há segundo classificado pra aplicar
    expect(v.billableAmountCents).toBe(0);
  });
});

describe("valuateEntry — BigInt hardening: valores grandes permanecem exatos (Fase 9.3B hardening)", () => {
  it("seconds * centsPerHour ultrapassa Number.MAX_SAFE_INTEGER no meio do cálculo, mas o resultado final (seguro) sai EXATO", () => {
    // TaskTimeEntry.seconds é Int32 (até ~2^31 ≈ 2,15 bi) — 1.999.999.999s é
    // um valor real e válido (~63 anos). centsPerHour não tem teto no Zod —
    // 4.999.999 centavos/h (~R$50.000/h) é um erro de digitação plausível
    // (um zero a mais), não um valor inventado pro teste.
    const seconds = 1_999_999_999;
    const centsPerHour = 4_999_999;

    const rawProduct = BigInt(seconds) * BigInt(centsPerHour);
    // Confirma que o produto intermediário REALMENTE estoura — é isso que
    // faria uma multiplicação em `number` puro perder precisão.
    expect(rawProduct > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);

    const v = valuateEntry({
      seconds,
      regularSeconds: seconds,
      overtimeSeconds: 0,
      laborRateCents: centsPerHour,
      overtimeMultiplierBasisPoints: null,
      billableRateCents: null,
    });

    // Mesma fórmula de arredondamento (round half up), calculada em BigInt
    // puro AQUI no teste, independente da implementação — se `valuateEntry`
    // usasse `number` puro internamente, o resultado divergiria deste valor.
    const denom = BigInt(3600);
    const q = rawProduct / denom;
    const r = rawProduct % denom;
    const expected = r * BigInt(2) >= denom ? q + BigInt(1) : q;

    expect(v.laborCostCents).not.toBeNull();
    expect(BigInt(v.laborCostCents as number)).toBe(expected);
    expect(Number.isSafeInteger(v.laborCostCents)).toBe(true);
  });

  it("multiplicador de hora extra também passa por BigInt — resultado exato mesmo com taxa e segundos grandes", () => {
    const seconds = 1_800_000_000; // ~57 anos, metade regular metade overtime
    const centsPerHour = 3_333_333;
    const basisPoints = 15000; // 1,5x

    const v = valuateEntry({
      seconds,
      regularSeconds: seconds / 2,
      overtimeSeconds: seconds / 2,
      laborRateCents: centsPerHour,
      overtimeMultiplierBasisPoints: basisPoints,
      billableRateCents: null,
    });

    // regular: round(seconds/2 * rate / 3600); overtime: round(seconds/2 *
    // round(rate*1.5) / 3600) — replica em BigInt, célula por célula.
    const half = BigInt(seconds / 2);
    const rateBig = BigInt(centsPerHour);
    const regularExpected = half * rateBig;
    const regQ = regularExpected / BigInt(3600);
    const regR = regularExpected % BigInt(3600);
    const regularCost =
      regR * BigInt(2) >= BigInt(3600) ? regQ + BigInt(1) : regQ;

    const otRateNum = rateBig * BigInt(basisPoints);
    const otRateQ = otRateNum / BigInt(10000);
    const otRateR = otRateNum % BigInt(10000);
    const otRate =
      otRateR * BigInt(2) >= BigInt(10000) ? otRateQ + BigInt(1) : otRateQ;

    const otNum = half * otRate;
    const otQ = otNum / BigInt(3600);
    const otR = otNum % BigInt(3600);
    const overtimeCost =
      otR * BigInt(2) >= BigInt(3600) ? otQ + BigInt(1) : otQ;

    const expected = regularCost + overtimeCost;

    expect(v.laborCostCents).not.toBeNull();
    expect(BigInt(v.laborCostCents as number)).toBe(expected);
  });

  it("resultado final que ultrapassaria Number.MAX_SAFE_INTEGER lança RangeError em vez de corromper o valor silenciosamente", () => {
    expect(() =>
      valuateEntry({
        seconds: 2_000_000_000,
        regularSeconds: 2_000_000_000,
        overtimeSeconds: 0,
        laborRateCents: 999_999_999_999, // absurdo de propósito — testa o teto
        overtimeMultiplierBasisPoints: null,
        billableRateCents: null,
      }),
    ).toThrow(RangeError);
  });

  it("faturável também lança quando o total ultrapassaria o teto seguro", () => {
    expect(() =>
      valuateEntry({
        seconds: 2_000_000_000,
        regularSeconds: 2_000_000_000,
        overtimeSeconds: 0,
        laborRateCents: null,
        overtimeMultiplierBasisPoints: null,
        billableRateCents: 999_999_999_999,
      }),
    ).toThrow(RangeError);
  });
});
