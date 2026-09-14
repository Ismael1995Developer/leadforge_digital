/**
 * Recursos externos que uma CATEGORIA de serviço já inclui por padrão.
 *
 * O vínculo é pela categoria estável do Precifica (`Service.categoryId`, ver
 * `precifica/categorias-servico.ts`) — nunca pelo nome do serviço. Nome é
 * texto livre: "Gestão de Redes Sociais", "Social Media", "Pacote Instagram" e
 * "Redes sociais + tráfego" descrevem a mesma coisa e um `name.includes(...)`
 * erraria em todas as variações (e acertaria em "Gestão de tráfego para redes
 * sociais", que não é o caso).
 *
 * Constante no código, no mesmo padrão de `CATEGORY_TECHNICAL_AREAS`
 * (decisão já travada no Precifica: vínculo estrutural que muda raramente não
 * precisa de tabela nem de tela). O que É configurável fica no banco: custo,
 * câmbio, plano, capacidade e margem do `ExternalAddon`.
 *
 * `featureKey` é a chave de ligação — não o id do add-on, que é por
 * tenant/espaço. Quem resolve featureKey -> add-on é quem tem a lista em mão.
 */

export const SOCIAL_PUBLISHING_FEATURE_KEY = "social.publishing";

/** Categoria "Redes Sociais e Conteúdo" (SERVICE_CATEGORIES id `soc`). */
export const SOCIAL_MEDIA_CATEGORY_ID = "soc";

export interface ExternalAddonCategoryPreset {
  serviceCategoryId: string;
  featureKey: string;
  /** INCLUDED: entra no custo/preço do serviço, sem linha separada na proposta. */
  saleMode: "INCLUDED";
  /** Marcado por padrão ao escolher a categoria; o admin ainda pode desmarcar. */
  requiredByDefault: boolean;
}

export const EXTERNAL_ADDON_CATEGORY_PRESETS: readonly ExternalAddonCategoryPreset[] =
  [
    {
      serviceCategoryId: SOCIAL_MEDIA_CATEGORY_ID,
      featureKey: SOCIAL_PUBLISHING_FEATURE_KEY,
      saleMode: "INCLUDED",
      requiredByDefault: true,
    },
  ];

export function presetsForServiceCategory(
  serviceCategoryId: string | null | undefined,
): ExternalAddonCategoryPreset[] {
  if (!serviceCategoryId) return [];
  return EXTERNAL_ADDON_CATEGORY_PRESETS.filter(
    (preset) => preset.serviceCategoryId === serviceCategoryId,
  );
}

export function isPresetFeatureForCategory(
  serviceCategoryId: string | null | undefined,
  featureKey: string,
): boolean {
  return presetsForServiceCategory(serviceCategoryId).some(
    (preset) => preset.featureKey === featureKey,
  );
}
