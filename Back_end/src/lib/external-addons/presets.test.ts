import { describe, expect, it } from "vitest";
import { SERVICE_CATEGORIES } from "@backend/lib/precifica/categorias-servico";
import {
  EXTERNAL_ADDON_CATEGORY_PRESETS,
  isPresetFeatureForCategory,
  presetsForServiceCategory,
  SOCIAL_MEDIA_CATEGORY_ID,
  SOCIAL_PUBLISHING_FEATURE_KEY,
} from "./presets";

describe("presets de recurso externo por categoria de serviço", () => {
  it("Gestão de Redes Sociais traz a publicação automatizada como INCLUÍDO por padrão", () => {
    const presets = presetsForServiceCategory(SOCIAL_MEDIA_CATEGORY_ID);

    expect(presets).toHaveLength(1);
    expect(presets[0]).toMatchObject({
      featureKey: SOCIAL_PUBLISHING_FEATURE_KEY,
      saleMode: "INCLUDED",
      requiredByDefault: true,
    });
  });

  it("nenhuma outra categoria recebe o recurso automaticamente", () => {
    const outras = SERVICE_CATEGORIES.filter(
      (category) => category.id !== SOCIAL_MEDIA_CATEGORY_ID,
    );

    expect(outras.length).toBeGreaterThan(0);
    for (const category of outras) {
      expect(presetsForServiceCategory(category.id)).toEqual([]);
      expect(
        isPresetFeatureForCategory(category.id, SOCIAL_PUBLISHING_FEATURE_KEY),
      ).toBe(false);
    }
  });

  it("categoria ausente não aplica preset nenhum", () => {
    expect(presetsForServiceCategory(null)).toEqual([]);
    expect(presetsForServiceCategory(undefined)).toEqual([]);
    expect(presetsForServiceCategory("")).toEqual([]);
  });

  it("todo preset aponta para uma categoria que existe de verdade no Precifica", () => {
    const ids = new Set(SERVICE_CATEGORIES.map((category) => category.id));

    for (const preset of EXTERNAL_ADDON_CATEGORY_PRESETS) {
      expect(ids.has(preset.serviceCategoryId)).toBe(true);
    }
  });

  it("o vínculo é por categoria estável, não por nome de serviço", () => {
    // Nomes livres que descrevem gestão de redes sociais não decidem nada:
    // a categoria é a única fonte. Isso é o que evita o `name.includes(...)`.
    for (const nome of [
      "Gestão de Redes Sociais",
      "Social Media",
      "Pacote Instagram",
      "Gestão de tráfego para redes sociais",
    ]) {
      expect(presetsForServiceCategory(nome)).toEqual([]);
    }
  });
});
