/**
 * Quem pode receber cada relatório por e-mail.
 *
 * Alguns relatórios expõem dado INTERNO da execução: o de Jornada mostra
 * horas por executor (humano × IA) e por colaborador; o de Tarefas lista o
 * responsável de cada tarefa. Política de confidencialidade da execução: isso
 * nunca sai da equipe. O envio recusa, NO BACKEND, qualquer destinatário que
 * não seja usuário ativo do tenant — não depende de a tela esconder nada.
 *
 * Os demais relatórios (executivo, projetos, chamados, reuniões) são
 * agregados sem executor nem colaborador e podem ir a destinatário externo.
 */

import { prisma } from "@backend/lib/prisma";
import type { ReportKind } from "./validation";

export const INTERNAL_ONLY_REPORT_KINDS: readonly ReportKind[] = [
  "jornada",
  "tarefas",
];

export function isInternalOnlyReport(kind: ReportKind): boolean {
  return INTERNAL_ONLY_REPORT_KINDS.includes(kind);
}

export const INTERNAL_REPORT_RECIPIENTS_MESSAGE =
  "Este relatório traz dados internos da execução e só pode ser enviado a usuários da equipe.";

/** Destinatários que NÃO são usuários ativos do tenant (comparação sem caixa). */
export async function externalRecipients(
  tenantId: string,
  emails: string[],
): Promise<string[]> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  if (!wanted.length) return [];
  const internal = await prisma.user.findMany({
    where: {
      active: true,
      kind: "HUMAN",
      email: { in: wanted, mode: "insensitive" },
      tenantMemberships: { some: { tenantId, active: true } },
    },
    select: { email: true },
  });
  const ok = new Set(internal.map((u) => u.email.toLowerCase()));
  return wanted.filter((e) => !ok.has(e));
}
