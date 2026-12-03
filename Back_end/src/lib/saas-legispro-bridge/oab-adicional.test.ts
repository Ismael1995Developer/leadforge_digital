/**
 * Feature-042: o LegisPro recebe quantas OABs o escritório monitora no DJEN.
 * Todo plano inclui 1; cada extra "OAB adicional" soma +1 (cota djenOabs do
 * módulo de Processos); o teto é 5.
 */
import { describe, expect, it } from "vitest";

import { addonOnlyMetrics } from "@backend/lib/saas-catalog/draft-catalog";
import {
  DJEN_OABS_MAX,
  djenOabsFromRights,
  legisproLimitsFromRights,
} from "./modules";

const processos = (
  djenOabs: number | undefined,
  over: Partial<{ access: string; killedByFlag: boolean }> = {},
) =>
  ({
    moduleKey: "jur.processos",
    access: "operate",
    write: true,
    killedByFlag: false,
    limits: djenOabs === undefined ? { activeProcesses: 30 } : { djenOabs },
    ...over,
  }) as never;

describe("OABs do DJEN pela ponte", () => {
  it("sem extra: só a inclusa", () => {
    expect(djenOabsFromRights({ modules: [processos(undefined)] })).toBe(1);
    expect(djenOabsFromRights({ modules: [] })).toBe(1);
  });

  it("cada extra soma +1, até o teto de 5", () => {
    expect(djenOabsFromRights({ modules: [processos(1)] })).toBe(2);
    expect(djenOabsFromRights({ modules: [processos(4)] })).toBe(5);
    expect(djenOabsFromRights({ modules: [processos(9)] })).toBe(DJEN_OABS_MAX);
  });

  it("Processos só em leitura ou desligado não conta extra", () => {
    expect(
      djenOabsFromRights({
        modules: [processos(3, { access: "read_export" })],
      }),
    ).toBe(1);
    expect(
      djenOabsFromRights({ modules: [processos(3, { killedByFlag: true })] }),
    ).toBe(1);
  });

  it("envia usuários, armazenamento e processos do módulo em operação e omite o que não calculou", () => {
    const limits = legisproLimitsFromRights({
      modules: [
        {
          moduleKey: "jur.essencial",
          access: "operate",
          write: true,
          killedByFlag: false,
          limits: { users: 5 },
        },
        {
          moduleKey: "jur.processos",
          access: "operate",
          write: true,
          killedByFlag: false,
          limits: { activeProcesses: 300, djenOabs: 1 },
        },
        {
          moduleKey: "jur.documentos",
          access: "read_export",
          killedByFlag: false,
          limits: { storageGb: 100 },
        },
      ] as never,
    });
    expect(limits).toEqual({
      djenOabs: 2,
      users: 5,
      activeProcesses: 300,
    });
  });

  it("o editor oferece a cota de OABs para criar o extra", () => {
    expect(addonOnlyMetrics("erp_juridico")).toEqual([
      { moduleKey: "jur.processos", metric: "djenOabs" },
    ]);
    expect(addonOnlyMetrics("leadforge_flow")).toEqual([]);
  });
});
