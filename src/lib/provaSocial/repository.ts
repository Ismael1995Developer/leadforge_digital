/**
 * Indicadores numéricos da prova social em /crm-whatsapp-ia — uma única
 * linha por tenant, editável em Comercial > Website (admin).
 */

import { prisma } from "@/lib/prisma";
import type { ProvaSocialStatsDTO } from "./types";
import type { UpdateProvaSocialStatsInput } from "./validation";

const TENANT_ID = "leadforge";

const EMPTY: ProvaSocialStatsDTO = {
  negociosAtendidos: "",
  leadsProcessados: "",
  tempoRespostaMedio: "",
};

/**
 * Placeholders exibidos na LP pública enquanto o campo correspondente não
 * for preenchido no painel — nunca inventar um número aqui.
 */
const PLACEHOLDERS: ProvaSocialStatsDTO = {
  negociosAtendidos: "{{PREENCHER: número de negócios atendidos}}",
  leadsProcessados: "{{PREENCHER: leads processados pela IA}}",
  tempoRespostaMedio: "{{PREENCHER: tempo médio de resposta da IA}}",
};

function toDTO(row: {
  negociosAtendidos: string;
  leadsProcessados: string;
  tempoRespostaMedio: string;
}): ProvaSocialStatsDTO {
  return {
    negociosAtendidos: row.negociosAtendidos,
    leadsProcessados: row.leadsProcessados,
    tempoRespostaMedio: row.tempoRespostaMedio,
  };
}

/** Valores crus (podem vir vazios) — usado pelo formulário no painel. */
export async function getProvaSocialStats(): Promise<ProvaSocialStatsDTO> {
  const row = await prisma.provaSocialStats.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!row) return EMPTY;
  return toDTO(row);
}

export async function updateProvaSocialStats(
  input: UpdateProvaSocialStatsInput,
): Promise<ProvaSocialStatsDTO> {
  const row = await prisma.provaSocialStats.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
  });
  return toDTO(row);
}

/**
 * Valores para exibição pública — campo vazio cai no placeholder
 * {{PREENCHER: ...}} correspondente em vez de mostrar um número em branco.
 */
export async function getProvaSocialStatsForDisplay(): Promise<ProvaSocialStatsDTO> {
  const stats = await getProvaSocialStats();
  return {
    negociosAtendidos:
      stats.negociosAtendidos || PLACEHOLDERS.negociosAtendidos,
    leadsProcessados: stats.leadsProcessados || PLACEHOLDERS.leadsProcessados,
    tempoRespostaMedio:
      stats.tempoRespostaMedio || PLACEHOLDERS.tempoRespostaMedio,
  };
}
