/**
 * Formatação e entrada da tela de Metas — só apresentação: unidade-base ↔
 * texto. Nenhuma regra de meta é testada aqui (é do servidor).
 */

import { describe, expect, it } from "vitest";
import {
  describeRevision,
  formatAxisValue,
  formatPercent,
  formatPerDay,
  formatValue,
  inputFromValue,
  maskInput,
  parseInput,
} from "./goal-format";

/** O Intl separa "R$" do valor com espaço não separável (U+00A0). */
const plain = (text: string) => text.replace(/ /g, " ");

describe("formatValue", () => {
  it("(5) BRL sem centavos quando inteiro; com centavos quando há", () => {
    expect(plain(formatValue("CENTS", 12_000_000))).toBe("R$ 120.000");
    expect(plain(formatValue("CENTS", 189_335))).toBe("R$ 1.893,35");
  });

  it("(6) horas como h:mm; (7) contagem com milhar", () => {
    expect(formatValue("MINUTES", 92 * 60 + 43)).toBe("92h43");
    expect(formatValue("MINUTES", 160 * 60)).toBe("160h00");
    expect(formatValue("COUNT", 1_200)).toBe("1.200");
  });

  it("ritmo de contagem em décimos; percentual truncado", () => {
    expect(formatPerDay("COUNT", 1, 5)).toBe("0,5");
    expect(formatPerDay("MINUTES", 505, 5_050)).toBe("8h25");
    expect(formatPercent(5_299)).toBe("52%");
    expect(formatPercent(null)).toBe("—");
  });
});

describe("formatAxisValue", () => {
  it("marca de eixo curta: R$ compacto, horas inteiras, contagem compacta", () => {
    expect(plain(formatAxisValue("CENTS", 0))).toBe("R$ 0");
    expect(plain(formatAxisValue("CENTS", 95_000))).toBe("R$ 950");
    expect(plain(formatAxisValue("CENTS", 2_335_050))).toBe("R$ 23,4 mil");
    expect(plain(formatAxisValue("CENTS", 150_000_000))).toBe("R$ 1,5 mi");
    expect(formatAxisValue("MINUTES", 160 * 60 + 40)).toBe("161h");
    expect(plain(formatAxisValue("COUNT", 1_200))).toBe("1,2 mil");
  });
});

describe("parseInput", () => {
  it("R$: dígitos são centavos (a máscara já formata)", () => {
    expect(maskInput("CENTS", "12000000")).toBe("120.000,00");
    expect(parseInput("CENTS", "120.000,00")).toEqual({
      ok: true,
      value: 12_000_000,
    });
  });

  it("horas: inteiro, h:mm ou NhMM", () => {
    expect(parseInput("MINUTES", "160")).toEqual({ ok: true, value: 9_600 });
    expect(parseInput("MINUTES", "160:30")).toEqual({ ok: true, value: 9_630 });
    expect(parseInput("MINUTES", "92h43")).toEqual({ ok: true, value: 5_563 });
    expect(parseInput("MINUTES", "10:75").ok).toBe(false);
    expect(parseInput("MINUTES", "dez").ok).toBe(false);
  });

  it("(4) contagem: só inteiro; vazio e decimal são inválidos", () => {
    expect(parseInput("COUNT", "1.200")).toEqual({ ok: true, value: 1_200 });
    expect(parseInput("COUNT", "1,5").ok).toBe(false);
    expect(parseInput("COUNT", "").ok).toBe(false);
    expect(parseInput("COUNT", "9999999999").ok).toBe(false);
  });

  it("campo de edição parte do valor gravado", () => {
    expect(inputFromValue("CENTS", 12_000_000)).toBe("120.000,00");
    expect(inputFromValue("MINUTES", 9_630)).toBe("160:30");
    expect(inputFromValue("MINUTES", 9_600)).toBe("160");
    expect(inputFromValue("COUNT", 120)).toBe("120");
  });
});

describe("describeRevision", () => {
  it("alteração: antes → depois, meses redistribuídos e preservados", () => {
    const text = describeRevision(
      "TARGET_CHANGED",
      {
        fields: [{ field: "annualTarget", from: 12_000_000, to: 15_000_000 }],
        months: [
          { month: 11, from: 1_000_000, to: 2_500_000 },
          { month: 12, from: 1_000_000, to: 2_500_000 },
        ],
        lockedMonths: [1, 2],
      },
      "CENTS",
    );
    expect({ ...text, lines: text.lines.map(plain) }).toEqual({
      title: "Meta anual alterada",
      lines: [
        "R$ 120.000 → R$ 150.000",
        "2 meses abertos redistribuídos.",
        "Meses encerrados preservados: jan, fev.",
      ],
    });
  });

  it("criação e arquivamento", () => {
    expect(
      describeRevision(
        "CREATED",
        { fields: [{ field: "annualTarget", from: null, to: 120 }] },
        "COUNT",
      ),
    ).toEqual({ title: "Meta criada", lines: ["Meta anual: 120"] });
    expect(
      describeRevision(
        "ACTIVE_FROM_CHANGED",
        {
          fields: [],
          activeFromMonth: { from: 1, to: 10 },
          inactiveMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9],
          months: [{ month: 10, from: 10, to: 40 }],
        },
        "COUNT",
      ).title,
    ).toBe("Início do ano de metas alterado");
    expect(describeRevision("ARCHIVED", { fields: [] }, "COUNT").title).toBe(
      "Meta arquivada",
    );
  });
});
