/**
 * Entrada do FORMULÁRIO DE CONTATO do site da Ultratech (seção #contato da
 * home). Antes o site mandava e-mail por conta própria (nodemailer/Gmail) e o
 * contato não chegava à LeadForge; agora vem servidor-a-servidor pela rota
 * `/api/public/contato-ultratech` e cai no espaço `solar`, junto com os pedidos
 * de serviço da Ultratech (mesmo molde de `servico-eletrico.ts`).
 *
 * - Client do espaço solar: reaproveitado pelo e-mail; se já existe, só os
 *   campos vazios são completados (nunca sobrescreve dado preenchido).
 * - Project no fluxo do serviço escolhido, na 1ª etapa do quadro. O formulário
 *   manda o RÓTULO do serviço; o mapa fixo abaixo o converte para o id do
 *   catálogo (lib/projetos/config.ts). Rótulo desconhecido → fluxo `laudo`.
 * - Todos os campos do formulário ficam em `Project.data`, para nada se perder.
 *
 * Roda fora de sessão/cookie. Sem migração: só colunas que já existem.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import {
  getFlowBoardStages,
  getServiceType,
  type ProjectFlowId,
} from "@backend/lib/projetos/config";

const TENANT_ID = "leadforge";
const SPACE = "solar"; // espaço Ultratech no LeadForge OS
const FALLBACK_FLOW: ProjectFlowId = "laudo";
export const CONTATO_ULTRATECH_ORIGEM =
  "Site Ultratech (formulário de contato)";

/**
 * Rótulo do `<select>` "Tipo de serviço" do site → id do catálogo. Laudo e
 * Consultoria caem no parecer técnico (é o id que a página de laudos da
 * Ultratech já usa em /servicos-ultratech).
 */
export const SERVICO_CONTATO_PARA_CATALOGO: Readonly<Record<string, string>> = {
  "Projeto Fotovoltaico": "microgeracao_fv",
  "SPDA e Aterramento": "projeto_spda",
  "Projeto Elétrico Industrial": "projeto_eletrico_industrial",
  "Aterramento e DPS": "projeto_aterramento",
  "Termografia Elétrica": "termografia",
  "Laudo de Engenharia Elétrica": "parecer_tecnico",
  "Consultoria Técnica": "parecer_tecnico",
};

export interface ContatoUltratechInput {
  empresa: string;
  responsavel: string;
  cargo: string;
  telefone: string;
  email: string;
  cpfCnpj: string;
  cidade: string;
  estado: string;
  tipoCliente: string;
  tipoServico: string;
  potencia?: string;
  concessionaria?: string;
  descricaoProjeto: string;
  lgpd: true;
}

export interface ContatoUltratechResult {
  clientId: string;
  projectId: string;
  projectTitle: string;
  /** Rótulo do serviço no catálogo (ou o informado, no fallback). */
  servicoLabel: string;
  /** Id do catálogo; `null` quando caiu no fallback. */
  serviceTypeId: string | null;
  flow: ProjectFlowId;
}

/** Serviço do catálogo para o rótulo do formulário (ou fallback). */
export function resolveServicoContato(tipoServico: string): {
  serviceTypeId: string | null;
  flow: ProjectFlowId;
  label: string;
} {
  const id = SERVICO_CONTATO_PARA_CATALOGO[tipoServico.trim()];
  const svc = id ? getServiceType(id) : undefined;
  if (!svc) {
    return { serviceTypeId: null, flow: FALLBACK_FLOW, label: tipoServico };
  }
  return { serviceTypeId: svc.id, flow: svc.flow, label: svc.label };
}

function personTypeFrom(cpfCnpj: string): "PF" | "PJ" | null {
  const digits = cpfCnpj.replace(/\D/g, "");
  if (digits.length === 11) return "PF";
  if (digits.length === 14) return "PJ";
  return null;
}

function blank(value: string | null | undefined): boolean {
  return value == null || value.trim() === "";
}

export async function createContatoUltratechIntake(
  input: ContatoUltratechInput,
  now: Date = new Date(),
): Promise<ContatoUltratechResult> {
  const servico = resolveServicoContato(input.tipoServico);
  const firstStage = getFlowBoardStages(servico.flow)[0].id;
  const personType = personTypeFrom(input.cpfCnpj);

  // 1) Cliente (espaço solar) — reusa um existente por e-mail no mesmo espaço.
  const existing = await prisma.client.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      deletedAt: null,
      email: input.email,
    },
    select: {
      id: true,
      contactName: true,
      whatsapp: true,
      cpfCnpj: true,
      personType: true,
      city: true,
      state: true,
      segment: true,
    },
  });

  let clientId: string;
  if (existing) {
    // Completa só o que está vazio; nada preenchido é sobrescrito.
    const fill: Prisma.ClientUpdateInput = {};
    if (blank(existing.contactName)) fill.contactName = input.responsavel;
    if (blank(existing.whatsapp)) fill.whatsapp = input.telefone;
    if (blank(existing.cpfCnpj)) fill.cpfCnpj = input.cpfCnpj;
    if (!existing.personType && personType) fill.personType = personType;
    if (blank(existing.city)) fill.city = input.cidade;
    if (blank(existing.state)) fill.state = input.estado;
    if (blank(existing.segment)) fill.segment = input.tipoCliente;
    if (Object.keys(fill).length > 0) {
      await prisma.client.update({ where: { id: existing.id }, data: fill });
    }
    clientId = existing.id;
  } else {
    const created = await prisma.client.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        companyName: input.empresa,
        contactName: input.responsavel,
        whatsapp: input.telefone,
        email: input.email,
        cpfCnpj: input.cpfCnpj,
        personType,
        city: input.cidade,
        state: input.estado,
        segment: input.tipoCliente,
        status: "LEAD",
        notes: `Contato pelo site Ultratech: "${servico.label}".`,
      },
      select: { id: true },
    });
    clientId = created.id;
  }

  // 2) Projeto (espaço solar, fluxo do serviço). Todos os campos do formulário
  //    vão em `data`: o painel mostra e nada se perde.
  const data: Record<string, unknown> = {
    origem: CONTATO_ULTRATECH_ORIGEM,
    empresa: input.empresa,
    responsavel: input.responsavel,
    cargo: input.cargo,
    telefone: input.telefone,
    email: input.email,
    cpfCnpj: input.cpfCnpj,
    cidade: input.cidade,
    estado: input.estado,
    tipoCliente: input.tipoCliente,
    tipoServico: input.tipoServico,
    potencia: input.potencia || undefined,
    concessionaria: input.concessionaria || undefined,
    descricaoProjeto: input.descricaoProjeto,
    lgpdAceito: true,
    recebidoEm: now.toISOString(),
  };
  for (const k of Object.keys(data)) {
    if (data[k] === undefined) delete data[k];
  }

  const position = await prisma.project.count({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      flow: servico.flow,
      stage: firstStage,
      deletedAt: null,
    },
  });

  const project = await prisma.project.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Contato: ${input.tipoServico} — ${input.empresa}`.slice(0, 200),
      flow: servico.flow,
      serviceType: servico.serviceTypeId ?? "contato_site",
      stage: firstStage,
      clientId,
      priority: "MEDIUM",
      data: data as Prisma.InputJsonValue,
      position,
    },
    select: { id: true, title: true },
  });

  return {
    clientId,
    projectId: project.id,
    projectTitle: project.title,
    servicoLabel: servico.label,
    serviceTypeId: servico.serviceTypeId,
    flow: servico.flow,
  };
}
