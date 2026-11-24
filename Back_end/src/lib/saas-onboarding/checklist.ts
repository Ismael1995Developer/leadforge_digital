/**
 * Onboarding do cliente SaaS como checklist DERIVADO DE FATOS (Feature-021.3).
 * Sem tabela: cada passo está feito se o dado existe no tenant. Nada é marcado
 * à mão, então nunca fica desatualizado nem pode ser forjado pelo navegador.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { SAAS_SPACE } from "@backend/lib/spaces/config";

type Db = PrismaClient | Prisma.TransactionClient;

export interface OnboardingFacts {
  contacts: number;
  deals: number;
  tasks: number;
  files: number;
  members: number;
}

export interface OnboardingStep {
  /** Passo fixo (`contact`…) ou id do passo configurado (Feature-052.2). */
  key: string;
  label: string;
  href: string;
  done: boolean;
}

export interface OnboardingDTO {
  steps: OnboardingStep[];
  done: number;
  total: number;
  complete: boolean;
  /** "Continuar depois" (052.2): o cartão fica escondido até esta data (ISO). */
  snoozedUntil?: string | null;
}

/** Regra pura: fatos → passos. */
export function buildChecklist(facts: OnboardingFacts): OnboardingDTO {
  const steps: OnboardingStep[] = [
    {
      key: "contact",
      label: "Cadastre o primeiro contato",
      href: "/flow/contatos",
      done: facts.contacts > 0,
    },
    {
      key: "deal",
      label: "Crie o primeiro negócio no funil",
      href: "/flow/crm",
      done: facts.deals > 0,
    },
    {
      key: "task",
      label: "Crie uma tarefa",
      href: "/flow/tarefas",
      done: facts.tasks > 0,
    },
    {
      key: "file",
      label: "Envie um arquivo",
      href: "/flow/arquivos",
      done: facts.files > 0,
    },
    {
      key: "team",
      label: "Convide alguém da equipe",
      href: "/flow/equipe",
      done: facts.members > 1,
    },
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, complete: done === steps.length };
}

/** Fatos medidos no servidor, sempre no tenant e no espaço do SaaS. */
export async function loadOnboardingFacts(
  db: Db,
  tenantId: string,
): Promise<OnboardingFacts> {
  const where = { tenantId, space: SAAS_SPACE };
  const alive = { ...where, deletedAt: null };
  const [contacts, deals, tasks, files, members] = await Promise.all([
    db.crmContact.count({ where: alive }),
    db.deal.count({ where: alive }),
    db.task.count({ where: alive }),
    db.spaceFile.count({ where }),
    db.tenantMembership.count({
      where: { tenantId, active: true, user: { active: true, kind: "HUMAN" } },
    }),
  ]);
  return { contacts, deals, tasks, files, members };
}

export async function loadOnboarding(
  db: Db,
  tenantId: string,
): Promise<OnboardingDTO> {
  return buildChecklist(await loadOnboardingFacts(db, tenantId));
}
