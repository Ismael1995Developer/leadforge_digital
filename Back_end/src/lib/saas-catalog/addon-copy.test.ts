/**
 * A5.6/A5.7 — descrição e unidade dos recursos extras corrigidas na origem:
 * a unidade vem do catálogo e o nome não pode contradizer a métrica. Nenhum
 * valor (preço, quantidade) é alterado.
 */
import { describe, expect, it } from "vitest";
import {
  ERP_METRICS,
  addonAmountText,
  addonLabelMetricConflict,
} from "./labels";

describe("addonAmountText", () => {
  it("usuários: singular e plural", () => {
    expect(addonAmountText("users", 1, ERP_METRICS.users)).toBe("+1 Usuário");
    expect(addonAmountText("users", 50, ERP_METRICS.users)).toBe(
      "+50 Usuários",
    );
  });

  it("armazenamento leva a unidade do catálogo (GB), não só o nome", () => {
    expect(addonAmountText("storageGb", 5, ERP_METRICS.storageGb)).toBe(
      "+5 GB de armazenamento",
    );
  });

  it("processos ativos e OABs", () => {
    expect(
      addonAmountText("activeProcesses", 50, ERP_METRICS.activeProcesses),
    ).toBe("+50 Processos ativos");
    expect(addonAmountText("djenOabs", 1, ERP_METRICS.djenOabs)).toBe(
      "+1 OABs monitoradas (DJEN)",
    );
  });

  it("métrica fora do catálogo do cliente usa o rótulo interno", () => {
    expect(addonAmountText("aiCents", 100, undefined)).toBe(
      "+100 IA (centavos)",
    );
  });
});

describe("addonLabelMetricConflict", () => {
  it("nome de processos somando usuários é contradição", () => {
    expect(addonLabelMetricConflict("Processos adicionais", "users")).toBe(
      true,
    );
  });

  it("nome coerente com a métrica passa", () => {
    expect(addonLabelMetricConflict("Usuários adicionais", "users")).toBe(
      false,
    );
    expect(
      addonLabelMetricConflict("Processos adicionais", "activeProcesses"),
    ).toBe(false);
    expect(addonLabelMetricConflict("Armazenamento extra", "storageGb")).toBe(
      false,
    );
    expect(addonLabelMetricConflict("Espaço extra (GB)", "storageGb")).toBe(
      false,
    );
    expect(addonLabelMetricConflict("OAB adicional no DJEN", "djenOabs")).toBe(
      false,
    );
  });

  it("armazenamento somando usuários é contradição; acentos não enganam", () => {
    expect(addonLabelMetricConflict("Armazenamento extra", "users")).toBe(true);
    expect(addonLabelMetricConflict("Usuário extra", "activeProcesses")).toBe(
      true,
    );
  });

  it("nome genérico, sem rótulo ou métrica desconhecida: não bloqueia", () => {
    expect(addonLabelMetricConflict("Pacote turbo", "users")).toBe(false);
    expect(addonLabelMetricConflict(undefined, "users")).toBe(false);
    expect(addonLabelMetricConflict("Usuários", "metrica_nova")).toBe(false);
  });
});
