/**
 * Tipos do módulo de Usuários (gestão de equipe/colaboradores).
 * Bloco isolado e reutilizável: types + validation + repository + schedule.
 */

import type { SpaceId } from "@backend/lib/spaces/config";
import type { UserEmailNotificationKey } from "@backend/lib/notificacoes/email-permissions";

/** Níveis de acesso. Admin gerencia usuários e vê todos os espaços. */
export const ROLES = ["admin", "colaborador"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrador",
  colaborador: "Colaborador",
};

/** Pessoa ou agente de IA (`User.kind`) — definido na criação, nunca trocado. */
export const USER_KIND_LABELS = {
  HUMAN: "Humano",
  AI: "IA",
} as const;
export type UserKind = keyof typeof USER_KIND_LABELS;

/**
 * Quem pode entrar pela tela de login (senha). Conta desligada nunca; conta de
 * IA nunca — o acesso dela é por chave de API. Conta só com login social
 * (Feature-076, `hasPassword = false`) nunca: o hash gravado é inutilizável e
 * a pessoa entra pelo provedor ou define a primeira senha pela recuperação.
 */
export function canLoginWithPassword(u: {
  active: boolean;
  kind: UserKind;
  hasPassword: boolean;
}): boolean {
  return u.active && u.kind === "HUMAN" && u.hasPassword === true;
}

export function isAdminRole(role: string | null | undefined): boolean {
  return role === "admin";
}

/** Usuário serializado para a UI (sem o hash de senha). */
export interface UserDTO {
  id: string;
  name: string;
  email: string;
  kind: UserKind;
  role: Role;
  spaces: SpaceId[];
  /** Espaços cujo WhatsApp o colaborador pode ver/usar (subconjunto de `spaces`). */
  whatsappSpaces: SpaceId[];
  /** Notificações que o usuário recebe por e-mail — permissão do admin.
   *  Sempre vazio em usuário de IA. */
  emailNotifications: UserEmailNotificationKey[];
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

/** Horário/jornada de trabalho de um colaborador — uma por usuário+espaço
 *  (Fase 8.4): o mesmo colaborador pode ter expedientes diferentes em cada
 *  espaço que acessa. */
export interface WorkScheduleDTO {
  userId: string;
  space: SpaceId;
  /** IANA (ex.: "America/Sao_Paulo") — determinístico por jornada, nunca
   *  hardcoded no código; usado pela futura classificação hora normal/extra. */
  timezone: string;
  workDays: number[]; // 0=domingo … 6=sábado
  workStart: string; // HH:MM
  workEnd: string; // HH:MM
  breaks: WorkBreak[];
  autoPause: boolean;
  /** Limita a sessão ao fim do expediente se o cronômetro ficar aberto. */
  autoCloseAtEnd: boolean;
  /** Meta semanal de horas, em MINUTOS inteiros (Fase 9.2) — ex.: 44h = 2640.
   *  Null = sem meta configurada. Independente da grade diária acima; nunca
   *  recalculada automaticamente quando ela muda. */
  weeklyTargetMinutes: number | null;
}
