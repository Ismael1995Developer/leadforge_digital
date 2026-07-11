/**
 * Tipos do módulo Vínculos — vínculo profissional de um usuário POR ESPAÇO
 * (sócio × CLT/terceiro), independente da lista `spaces` de acesso.
 */

import type { UserSpaceRole, VinculoTipo } from "@prisma/client";
import type { SpaceId } from "@/lib/spaces/config";

export type { VinculoTipo };

export const VINCULO_TIPOS: VinculoTipo[] = ["SOCIO", "CLT", "TERCEIRO"];

export const VINCULO_TIPO_LABELS: Record<VinculoTipo, string> = {
  SOCIO: "Sócio",
  CLT: "CLT",
  TERCEIRO: "Terceiro",
};

export interface UserSpaceRoleDTO
  extends Omit<
    UserSpaceRole,
    "space" | "salary" | "profitSharePercent" | "createdAt" | "updatedAt"
  > {
  space: SpaceId;
  salary: number | null;
  profitSharePercent: number | null;
  createdAt: string;
  updatedAt: string;
}
