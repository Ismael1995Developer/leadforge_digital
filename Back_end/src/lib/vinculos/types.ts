/**
 * Tipos do módulo Vínculos — vínculo profissional de um usuário POR ESPAÇO
 * (sócio × CLT/terceiro), independente da lista `spaces` de acesso.
 */

import type { UserSpaceRole, VinculoTipo } from "@prisma/client";
import type { SpaceId } from "@backend/lib/spaces/config";

export type { VinculoTipo };

export const VINCULO_TIPOS: VinculoTipo[] = ["SOCIO", "CLT", "TERCEIRO"];

export const VINCULO_TIPO_LABELS: Record<VinculoTipo, string> = {
  SOCIO: "Sócio",
  CLT: "CLT",
  TERCEIRO: "Terceiro",
};

export const DEPARTAMENTOS = [
  "social_midia",
  "financeiro",
  "analista_sistemas",
  "web_site",
  "comercial",
  "atendimento",
  "design",
] as const;

export type Departamento = (typeof DEPARTAMENTOS)[number];

export const DEPARTAMENTO_LABELS: Record<Departamento, string> = {
  social_midia: "Social Mídia",
  financeiro: "Financeiro",
  analista_sistemas: "Analista de Sistemas",
  web_site: "Web Site",
  comercial: "Comercial",
  atendimento: "Atendimento",
  design: "Design",
};

export interface UserSpaceRoleDTO
  extends Omit<
    UserSpaceRole,
    | "space"
    | "salary"
    | "profitSharePercent"
    | "departamentos"
    | "createdAt"
    | "updatedAt"
  > {
  space: SpaceId;
  salary: number | null;
  profitSharePercent: number | null;
  departamentos: string[];
  createdAt: string;
  updatedAt: string;
}
