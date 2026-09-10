/**
 * Importação manual de ProspectCompany (resultado do scraping) para o CRM —
 * requisito 6 do briefing: usa as regras EXISTENTES de deduplicação, não uma
 * versão nova. `ProspectCompany` é uma empresa, não uma pessoa de contato,
 * então o par certo não é `CrmContact`/`findCrmContactDuplicates` (que
 * modelam contato de um Client já existente) e sim `Client`+`Deal`, seguindo
 * o próprio roadmap do módulo (docs/architecture/prospect-ai.md, item 6):
 * `findOrCreatePublicClient` (dedup por CPF/CNPJ → e-mail → WhatsApp,
 * complementa sem sobrescrever) + `createDeal` (funil do CRM).
 */

import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpaceId } from "@/lib/spaces/server";
import { NotFoundError } from "@/lib/api";
import {
  findOrCreatePublicClient,
  type PublicClientInput,
} from "@/lib/clientes/repository";
import { createDeal } from "@/lib/crm/repository";

export interface ImportResult {
  companyId: string;
  companyName: string;
  clientId: string;
  clientCreated: boolean;
  dealId: string;
  alreadyConverted: boolean;
}

export async function importScrapeCompaniesToCrm(
  companyIds: string[],
  userId?: string,
): Promise<ImportResult[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();

  const companies = await prisma.prospectCompany.findMany({
    where: { id: { in: companyIds }, tenantId, space, deletedAt: null },
  });
  if (companies.length === 0) {
    throw new NotFoundError("Nenhuma empresa encontrada para importar.");
  }

  const results: ImportResult[] = [];

  for (const company of companies) {
    // Idempotência: reimportar uma empresa já convertida não cria Deal
    // duplicado — só devolve o vínculo já existente.
    if (company.status === "CONVERTIDA" && company.convertedClientId) {
      const existingDeal = await prisma.deal.findFirst({
        where: { tenantId, space, clientId: company.convertedClientId },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      results.push({
        companyId: company.id,
        companyName: company.name,
        clientId: company.convertedClientId,
        clientCreated: false,
        dealId: existingDeal?.id ?? "",
        alreadyConverted: true,
      });
      continue;
    }

    // Client.whatsapp é o único campo de telefone do model — o telefone
    // coletado do Google Maps entra ali, mesmo não sendo confirmadamente um
    // número de WhatsApp (mesma convenção usada em outros pontos do CRM).
    const input: PublicClientInput = {
      nome: company.name,
      whatsapp: company.phone ?? "",
      email: company.email ?? "",
      cpfCnpj: company.cnpj ?? undefined,
      space,
      segment: company.segment ?? undefined,
      notes: `Importado da Prospecção Google Maps${company.address ? ` — ${company.address}` : ""}.`,
    };
    const { client, created } = await findOrCreatePublicClient(input);

    const deal = await createDeal(
      {
        title: company.name,
        clientId: client.id,
        source: "Prospecção Google Maps",
      },
      userId,
      space,
    );

    await prisma.prospectCompany.update({
      where: { id: company.id },
      data: {
        status: "CONVERTIDA",
        convertedClientId: client.id,
        convertedAt: new Date(),
      },
    });
    await prisma.prospectEvent.create({
      data: {
        companyId: company.id,
        type: "convertida",
        message: `Convertida em cliente/negócio no CRM.`,
        payload: { clientId: client.id, dealId: deal.id },
        createdById: userId ?? null,
      },
    });

    results.push({
      companyId: company.id,
      companyName: company.name,
      clientId: client.id,
      clientCreated: created,
      dealId: deal.id,
      alreadyConverted: false,
    });
  }

  return results;
}
