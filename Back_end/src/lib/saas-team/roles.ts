/**
 * Papéis da equipe do cliente SaaS (Feature-021.1). Regra pura.
 *
 * Vivem em `TenantMembership.role` (texto): `owner` (titular), `manager`
 * (administrador) e `member`. O administrador gere a equipe, mas não é dono da
 * conta: plano, cobrança e a gestão de outros administradores seguem do titular.
 */

export const TEAM_ROLES = ["owner", "manager", "member"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const TEAM_ROLE_LABEL: Record<TeamRole, string> = {
  owner: "Titular",
  manager: "Administrador",
  member: "Membro",
};

/** Papéis que um convite pode conceder (nunca o de titular). */
export type InvitableRole = Exclude<TeamRole, "owner">;

export function parseTeamRole(value: string | null | undefined): TeamRole {
  return value === "owner" || value === "manager" ? value : "member";
}

/** Quem gere a equipe: titular e administrador. */
export function canManageTeam(role: TeamRole): boolean {
  return role === "owner" || role === "manager";
}

/** Quem pode convidar (ou revogar convite de) alguém com o papel `target`. */
export function canInviteRole(actor: TeamRole, target: InvitableRole): boolean {
  if (actor === "owner") return true;
  return actor === "manager" && target === "member";
}

/** Quem pode ligar/desligar a conta de alguém com o papel `target`. */
export function canToggleMember(actor: TeamRole, target: TeamRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  return actor === "manager" && target === "member";
}
