/**
 * Entrada de LEAD de serviço de engenharia elétrica (Termografia, Aterramento,
 * SPDA, Laudos, Projetos Elétricos Industriais, etc.) vinda do site da
 * Ultratech. Diferente da microgeração: sem calculadora de preço, sem
 * checkout, sem upload de documento — só os dados básicos de contato. Cria
 * Client + Project no espaço `solar` (mesmo espaço Ultratech no LeadForge OS),
 * aproveitando o módulo de Projetos de Engenharia Elétrica já existente (5
 * fluxos Kanban) via o catálogo de serviços de lib/projetos/config.
 *
 * Roda FORA de sessão/cookie (chamada vem de outro domínio, via proxy
 * servidor-a-servidor autenticado por segredo) — mesmo padrão de
 * lib/intake/solar-project.ts.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import {
  getServiceType,
  getFlowBoardStages,
  type ProjectFlowId,
} from "@backend/lib/projetos/config";

const TENANT_ID = "leadforge";
const SPACE = "solar"; // espaço Ultratech no LeadForge OS
const FALLBACK_FLOW: ProjectFlowId = "laudo";

export type ClientTypeInput = "integrador" | "cliente-final" | "instalador";

export interface ServicoIntakeInput {
  nome: string;
  clientType?: ClientTypeInput;
  whatsapp: string;
  email: string;
  /** Id do catálogo (lib/projetos/config.ts), ex.: "termografia". */
  servicoId: string;
  /** Rótulo legível do serviço (da página de origem), fallback se servicoId não bater no catálogo. */
  servico: string;
  mensagem?: string;
}

export interface ServicoIntakeResult {
  clientId: string;
  projectId: string;
  projectTitle: string;
  servicoLabel: string;
}

const CLIENT_TYPE_LABELS: Record<ClientTypeInput, string> = {
  integrador: "Integrador",
  "cliente-final": "Cliente Final",
  instalador: "Instalador",
};

export async function createServicoEletricoIntake(
  input: ServicoIntakeInput,
): Promise<ServicoIntakeResult> {
  const svc = getServiceType(input.servicoId);
  const flow = svc?.flow ?? FALLBACK_FLOW;
  const firstStage = getFlowBoardStages(flow)[0].id;
  const servicoLabel = svc?.label ?? input.servico;

  // 1) Cliente (espaço solar) — reusa um existente por e-mail no mesmo espaço.
  const existing = await prisma.client.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      deletedAt: null,
      email: input.email,
    },
    select: { id: true },
  });

  const clientId =
    existing?.id ??
    (
      await prisma.client.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          companyName: input.nome,
          contactName: input.nome,
          whatsapp: input.whatsapp,
          email: input.email,
          segment: input.clientType
            ? CLIENT_TYPE_LABELS[input.clientType]
            : undefined,
          status: "LEAD",
          notes: `Solicitação de "${servicoLabel}" pelo site Ultratech.`,
        },
        select: { id: true },
      })
    ).id;

  // 2) Projeto (espaço solar, fluxo do catálogo do serviço). Sem campos
  //    técnicos aqui — só a mensagem livre do cliente e a origem.
  const data: Record<string, unknown> = {
    origem: "Site Ultratech (formulário de serviço)",
    tipoCliente: input.clientType
      ? CLIENT_TYPE_LABELS[input.clientType]
      : undefined,
    mensagem: input.mensagem || undefined,
  };
  for (const k of Object.keys(data)) {
    if (data[k] === undefined) delete data[k];
  }

  const count = await prisma.project.count({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      flow,
      stage: firstStage,
      deletedAt: null,
    },
  });

  const project = await prisma.project.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `${servicoLabel} — ${input.nome}`,
      flow,
      serviceType: svc?.id ?? input.servicoId,
      stage: firstStage,
      clientId,
      priority: "MEDIUM",
      data: data as Prisma.InputJsonValue,
      position: count,
    },
    select: { id: true, title: true },
  });

  return {
    clientId,
    projectId: project.id,
    projectTitle: project.title,
    servicoLabel,
  };
}
