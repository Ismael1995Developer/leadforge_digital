/**
 * Importação manual de ProspectCompany (resultado do scraping/enriquecimento)
 * para o CRM — usa as regras EXISTENTES de deduplicação, não uma versão
 * nova. `ProspectCompany` é uma empresa, não uma pessoa de contato, então o
 * par certo não é `CrmContact`/`findCrmContactDuplicates` (que modelam
 * contato de um Client já existente) e sim `Client`+`Deal`:
 * `findOrCreateClientIdentity` (dedup por CPF/CNPJ → e-mail → WhatsApp,
 * complementa sem sobrescrever) + `createDeal` (funil do CRM).
 *
 * Chama `findOrCreateClientIdentity` diretamente (não o wrapper
 * `findOrCreatePublicClient`, que mantém uma assinatura estreita usada por
 * `/api/public/leads` e afins) porque a Prospecção precisa passar campos que
 * aquele wrapper não expõe (website, redes sociais, endereço estruturado,
 * telefone não confirmado como WhatsApp).
 */

import type { ProspectCompany } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentTenantId } from "@/lib/tenant/context";
import { getActiveSpaceId } from "@/lib/spaces/server";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/lib/api";
import { logWarn } from "@/lib/observability/logger";
import { findOrCreateClientIdentity } from "@/lib/clientes/identity";
import { createDeal } from "@/lib/crm/repository";

/** Erros "de negócio" já pensados pra virar mensagem de tela (mesmas
 *  classes que `handleApiError` mapeia pras rotas HTTP). Qualquer OUTRO
 *  erro (Prisma cru, timeout, bug inesperado) NUNCA chega na UI com sua
 *  mensagem original — vira um texto genérico, e o erro de verdade só é
 *  logado no servidor (nunca stack trace/detalhe interno pro usuário). */
const KNOWN_SAFE_ERRORS = [
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
] as const;

/** Exportado só pra teste unitário (`import.test.ts`) — nenhum outro
 *  arquivo deveria chamar isto fora de `importScrapeCompaniesToCrm`. */
export function safeImportErrorMessage(err: unknown): string {
  const isKnown = KNOWN_SAFE_ERRORS.some(
    (ErrorClass) => err instanceof ErrorClass,
  );
  if (isKnown && err instanceof Error) return err.message;
  return "Não foi possível importar esta empresa. Tente novamente ou revise os dados coletados.";
}

export interface ImportResult {
  companyId: string;
  companyName: string;
  clientId: string;
  clientCreated: boolean;
  dealId: string;
  alreadyConverted: boolean;
  /** Presente quando esta empresa específica falhou (ex.: CNPJ inválido) —
   *  o restante do lote selecionado continua sendo importado normalmente. */
  error?: string;
}

/** Endereço livre como fallback pras notas do Client, só quando o
 *  enriquecimento não conseguiu estruturar logradouro/número/bairro. */
function buildImportNotes(
  company: ProspectCompany,
  hasStructuredAddress: boolean,
): string {
  const base = "Importado da Prospecção Google Maps";
  if (hasStructuredAddress || !company.address) return `${base}.`;
  return `${base} — ${company.address}.`;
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

    // `company.phone` (Maps/site) NUNCA vira Client.whatsapp automaticamente
    // — só é WhatsApp de verdade quando a origem confirmou (ex.: link wa.me
    // achado no enriquecimento por site), e nesse caso já está em
    // `company.whatsapp`. Telefone comum vai em `Client.phone`, sem perder o
    // dado nem fingir uma confirmação que não existe.
    const hasStructuredAddress = Boolean(
      company.street || company.number || company.neighborhood,
    );

    try {
      const { client, created } = await findOrCreateClientIdentity({
        tenantId,
        space,
        nome: company.tradeName ?? company.name,
        whatsapp: company.whatsapp ?? undefined,
        phone: company.phone ?? undefined,
        email: company.email ?? undefined,
        cpfCnpj: company.cnpj ?? undefined,
        personType: company.cnpj ? "PJ" : undefined,
        segment: company.segment ?? company.category ?? undefined,
        website: company.website ?? undefined,
        instagram: company.instagram ?? undefined,
        facebook: company.facebook ?? undefined,
        linkedin: company.linkedin ?? undefined,
        // Endereço estruturado só quando o enriquecimento conseguiu separar
        // logradouro/número/bairro — senão fica só no `notes` abaixo, pra
        // não gravar campos estruturados furados a partir de um parse ruim.
        zipCode: hasStructuredAddress
          ? (company.zipCode ?? undefined)
          : undefined,
        streetName: hasStructuredAddress
          ? (company.street ?? undefined)
          : undefined,
        streetNumber: hasStructuredAddress
          ? (company.number ?? undefined)
          : undefined,
        complement: hasStructuredAddress
          ? (company.complement ?? undefined)
          : undefined,
        neighborhood: hasStructuredAddress
          ? (company.neighborhood ?? undefined)
          : undefined,
        city: company.city ?? undefined,
        state: company.state ?? undefined,
        notes: buildImportNotes(company, hasStructuredAddress),
        origin: "prospect-import",
      });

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
    } catch (err) {
      // Uma empresa com dado ruim (ex.: CNPJ inválido coletado do site) não
      // pode travar a importação das outras empresas selecionadas no lote.
      const message = safeImportErrorMessage(err);
      // O erro CRU (pode ser um PrismaClientKnownRequestError com detalhe
      // interno) só vai pro log técnico — nunca pra UI nem pro evento
      // salvo no banco, que o usuário pode ver na tela de detalhes.
      void logWarn({
        scope: "prospect",
        action: "import-company-failed",
        message: `Falha ao importar ProspectCompany ${company.id} para o CRM: ${
          err instanceof Error ? err.message : String(err)
        }`,
        metadata: { companyId: company.id },
      });
      await prisma.prospectEvent
        .create({
          data: {
            companyId: company.id,
            type: "erro",
            message: `Falha ao importar para o CRM: ${message}`,
            createdById: userId ?? null,
          },
        })
        .catch(() => {});
      results.push({
        companyId: company.id,
        companyName: company.name,
        clientId: "",
        clientCreated: false,
        dealId: "",
        alreadyConverted: false,
        error: message,
      });
    }
  }

  return results;
}
