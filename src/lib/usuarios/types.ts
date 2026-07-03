/**
 * Tipos do módulo de Usuários (gestão de equipe/colaboradores).
 * Bloco isolado e reutilizável: types + validation + repository + schedule.
 */

import type { SpaceId } from "@/lib/spaces/config";

/** Níveis de acesso. Admin gerencia usuários e vê todos os espaços. */
export const ROLES = ["admin", "colaborador"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrador",
  colaborador: "Colaborador",
};

export function isAdminRole(role: string | null | undefined): boolean {
  return role === "admin";
}

/** Usuário serializado para a UI (sem o hash de senha). */
export interface UserDTO {
  id: string;
  name: string;
  email: string;
  role: Role;
  spaces: SpaceId[];
  /** Espaços cujo WhatsApp o colaborador pode ver/usar (subconjunto de `spaces`). */
  whatsappSpaces: SpaceId[];
  active: boolean;
  /** Se a verificação em duas etapas está ativa (permite ao admin desativá-la). */
  twoFactorEnabled: boolean;
  /** Último login bem-sucedido; `null` se o usuário nunca logou. */
  lastLoginAt: string | null;
  createdAt: string;
}

/** Intervalo dentro do expediente (almoço, café etc.). */
export interface WorkBreak {
  start: string; // HH:MM
  end: string; // HH:MM
  label: string;
}

/** Horário/jornada de trabalho de um colaborador. */
export interface WorkScheduleDTO {
  userId: string;
  workDays: number[]; // 0=domingo … 6=sábado
  workStart: string; // HH:MM
  workEnd: string; // HH:MM
  breaks: WorkBreak[];
  autoPause: boolean;
  /** Limita a sessão ao fim do expediente se o cronômetro ficar aberto. */
  autoCloseAtEnd: boolean;
}
