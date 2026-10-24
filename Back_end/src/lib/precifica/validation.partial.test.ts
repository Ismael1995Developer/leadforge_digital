/**
 * Duas telas gravam em `PUT /api/painel/precifica/settings`, cada uma dona de
 * metade dos campos. Enquanto os seis campos de preço eram obrigatórios no
 * schema, a aba "Operação" — que não os gerencia e nunca os enviou — levava
 * 400 "Dados inválidos." em TODA tentativa de salvar. Nunca funcionou.
 *
 * Estes testes fixam o contrato dos dois lados: cada aba consegue salvar o
 * que é dela, e o que ela não manda não é apagado.
 */

import { describe, expect, it } from "vitest";
import { pricingSettingsSchema } from "./validation";

/** Corpo exato que `OperacaoTab.save()` envia. */
const PAYLOAD_OPERACAO = {
  ticketOpenExposureLimitCents: 500000,
  ticketTriageSlaHours: 24,
  ticketTriagePresetHours: [4, 8, 24, 48],
  ticketEstimatePresetMinutes: [30, 60, 120, 180, 240],
  planningDefaultMinutes: 120,
  planningMaxMinutes: 300,
  taskEstimateMaxMinutes: 2400,
  planningPresetMinutes: [120, 180, 240, 300],
  betaReserveDefaultMinutes: 120,
  betaReservePresetMinutes: [60, 120, 180, 240],
  warrantyDefaultDays: 30,
  warrantyPresetDays: [15, 30, 60, 90],
};

/** Corpo exato que `ParametrosTab.save()` envia. */
const PAYLOAD_PARAMETROS = {
  productiveHoursMonth: 160,
  defaultMargin: 0.3,
  minimumMargin: 0.1,
  operationalReserve: 0.05,
  defaultTaxRate: 0.06,
  defaultCommission: 0.04,
  roundingMode: "MULT_10" as const,
};

describe("pricingSettingsSchema — as duas abas gravam no mesmo endpoint", () => {
  it("aceita o payload da aba Operação, sem os campos de preço", () => {
    const r = pricingSettingsSchema.safeParse(PAYLOAD_OPERACAO);
    if (!r.success) {
      // Falhando, mostra QUAL campo recusou — o diagnóstico que faltou.
      throw new Error(
        r.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      );
    }
    expect(r.success).toBe(true);
  });

  it("aceita o payload da aba Parâmetros, sem os campos de operação", () => {
    expect(pricingSettingsSchema.safeParse(PAYLOAD_PARAMETROS).success).toBe(
      true,
    );
  });

  it("campo ausente sai como undefined — 'não mexi nisto', nunca zero", () => {
    const r = pricingSettingsSchema.parse(PAYLOAD_OPERACAO);
    // Zero aqui viraria margem zerada gravada por quem só salvou SLA.
    expect(r.defaultMargin).toBeUndefined();
    expect(r.productiveHoursMonth).toBeUndefined();
    expect(r.minimumMargin).toBeUndefined();
  });

  it("ficar opcional não afrouxa a validação do valor enviado", () => {
    // Fração fora de 0-1 continua recusada.
    expect(
      pricingSettingsSchema.safeParse({
        ...PAYLOAD_PARAMETROS,
        defaultMargin: 3,
      }).success,
    ).toBe(false);
    // Horas negativas continuam recusadas.
    expect(
      pricingSettingsSchema.safeParse({
        ...PAYLOAD_PARAMETROS,
        productiveHoursMonth: -1,
      }).success,
    ).toBe(false);
    // Opção de garantia acima do teto continua recusada.
    expect(
      pricingSettingsSchema.safeParse({
        ...PAYLOAD_OPERACAO,
        warrantyPresetDays: [15, 99999],
      }).success,
    ).toBe(false);
  });
});
