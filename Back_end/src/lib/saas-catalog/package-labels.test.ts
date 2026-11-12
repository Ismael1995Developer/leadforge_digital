import { describe, expect, it } from "vitest";

import {
  PackageLabelsError,
  applyLabelsPatch,
  cleanLabel,
  mergeLabels,
  packageLabelsBodySchema,
} from "./package-labels";
import { SAAS_PACKAGE_LABEL } from "./labels";

describe("nome dos planos", () => {
  it("sem nome salvo vale o padrão; nome salvo vence; linha inválida é ignorada", () => {
    expect(mergeLabels([])).toEqual(SAAS_PACKAGE_LABEL);
    expect(
      mergeLabels([
        { packageCode: "free", label: "Essencial" },
        { packageCode: "xpto", label: "Outro" },
        { packageCode: "plus", label: "   " },
      ]),
    ).toEqual({ ...SAAS_PACKAGE_LABEL, free: "Essencial" });
  });

  it("normaliza espaços", () => {
    expect(cleanLabel("  Plano   Essencial ")).toBe("Plano Essencial");
  });

  it("valida tamanho, caracteres e chaves desconhecidas", () => {
    const ok = (body: unknown) =>
      packageLabelsBodySchema.safeParse(body).success;
    expect(ok({ free: "Essencial" })).toBe(true);
    expect(ok({})).toBe(true);
    expect(ok({ free: "E" })).toBe(false);
    expect(ok({ free: "x".repeat(31) })).toBe(false);
    expect(ok({ free: "Plano <b>" })).toBe(false);
    expect(ok({ free: "Ok\u0000" })).toBe(false);
    expect(ok({ enterprise: "Enterprise" })).toBe(false);
  });

  it("aplica só o que veio e conserva o resto", () => {
    expect(
      applyLabelsPatch(SAAS_PACKAGE_LABEL, { free: " Essencial " }),
    ).toEqual({ ...SAAS_PACKAGE_LABEL, free: "Essencial" });
  });

  it("recusa dois planos com o mesmo nome, ignorando caixa e acento", () => {
    expect(() =>
      applyLabelsPatch(SAAS_PACKAGE_LABEL, { free: "PLUS" }),
    ).toThrow(PackageLabelsError);
    expect(() =>
      applyLabelsPatch(SAAS_PACKAGE_LABEL, { free: "Prémium" }),
    ).toThrow(PackageLabelsError);
    // trocar os dois de uma vez é válido
    expect(
      applyLabelsPatch(SAAS_PACKAGE_LABEL, { free: "Plus", plus: "Essencial" }),
    ).toMatchObject({ free: "Plus", plus: "Essencial" });
  });
});
