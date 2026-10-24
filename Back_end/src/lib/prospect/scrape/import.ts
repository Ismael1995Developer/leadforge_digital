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

import type { Prisma, ProspectCompany } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getActiveSpaceId } from "@backend/lib/spaces/server";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api";
import { logWarn } from "@backend/lib/observability/logger";
import { findOrCreateClientIdentity } from "@backend/lib/clientes/identity";
import type { ClientDTO } from "@backend/lib/clientes/types";
import {
  createDeal,
  prefillDealDigitalPresence,
} from "@backend/lib/crm/repository";
import { googleMapsPlaceId } from "./company-identity";
import { listScrapeCompanies } from "./repository";
import type {
  DigitalPresenceDiagnosisPrefill,
  DigitalPresencePrefillField,
  RespostaDiagnostico,
} from "@backend/lib/crm/commercial-diagnosis";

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

type ProspectEvidenceField =
  | "website"
  | "instagram"
  | "facebook"
  | "linkedin"
  | "whatsapp"
  | "email";
type ProspectEvidenceSource = "GOOGLE_MAPS" | "WEBSITE" | "JSON_LD";
type PrefillAuditSource = ProspectEvidenceSource | "PROSPECT_IMPORT";

interface ProspectImportEvidence {
  checked: Partial<Record<ProspectEvidenceField, ProspectEvidenceSource>>;
  sources: Partial<Record<ProspectEvidenceField, ProspectEvidenceSource>>;
}

interface DiagnosisPrefillAuditEntry {
  status: RespostaDiagnostico;
  evidenceSource: PrefillAuditSource;
}

type DiagnosisPrefillAudit = Partial<
  Record<DigitalPresencePrefillField, DiagnosisPrefillAuditEntry>
>;

const EVIDENCE_FIELDS = new Set<ProspectEvidenceField>([
  "website",
  "instagram",
  "facebook",
  "linkedin",
  "whatsapp",
  "email",
]);
const EVIDENCE_SOURCES = new Set<ProspectEvidenceSource>([
  "GOOGLE_MAPS",
  "WEBSITE",
  "JSON_LD",
]);

function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function collectImportEvidence(
  events: { companyId: string; payload: Prisma.JsonValue }[],
): Map<string, ProspectImportEvidence> {
  const byCompany = new Map<string, ProspectImportEvidence>();
  for (const event of events) {
    if (!isJsonObject(event.payload)) continue;
    const evidence = byCompany.get(event.companyId) ?? {
      checked: {},
      sources: {},
    };
    for (const kind of ["checked", "sources"] as const) {
      const values = event.payload[kind];
      if (!isJsonObject(values)) continue;
      for (const [field, source] of Object.entries(values)) {
        if (
          EVIDENCE_FIELDS.has(field as ProspectEvidenceField) &&
          typeof source === "string" &&
          EVIDENCE_SOURCES.has(source as ProspectEvidenceSource)
        ) {
          evidence[kind][field as ProspectEvidenceField] =
            source as ProspectEvidenceSource;
        }
      }
    }
    byCompany.set(event.companyId, evidence);
  }
  return byCompany;
}

function diagnosisPrefillAuditJson(
  audit: DiagnosisPrefillAudit,
): Prisma.InputJsonObject {
  return Object.fromEntries(
    Object.entries(audit).map(([field, entry]) => [
      field,
      {
        status: entry!.status,
        evidenceSource: entry!.evidenceSource,
      },
    ]),
  ) as Prisma.InputJsonObject;
}

/** Mapeia apenas campos suportados pelo Diagnóstico atual. LinkedIn e e-mail
 * permanecem no Client porque ainda não existem no shape do diagnóstico. */
export function buildProspectDiagnosisPrefill(
  company: Pick<
    ProspectCompany,
    "website" | "instagram" | "facebook" | "whatsapp"
  >,
  evidence: ProspectImportEvidence,
  client: Pick<ClientDTO, "website" | "instagram" | "facebook" | "whatsapp">,
): {
  prefill: DigitalPresenceDiagnosisPrefill;
  audit: DiagnosisPrefillAudit;
} {
  const prefill: DigitalPresenceDiagnosisPrefill = {};
  const audit: DiagnosisPrefillAudit = {};

  function mapField(
    sourceField: "website" | "instagram" | "facebook" | "whatsapp",
    targetField: DigitalPresencePrefillField,
    targetKey: keyof DigitalPresenceDiagnosisPrefill,
  ): void {
    const prospectValue = company[sourceField]?.trim();
    if (prospectValue) {
      prefill[targetKey] = "SIM";
      audit[targetField] = {
        status: "SIM",
        evidenceSource: evidence.sources[sourceField] ?? "PROSPECT_IMPORT",
      };
      return;
    }

    // Um Client encontrado por dedup pode ter um link manual que o prospect
    // não trouxe. Nesse caso a ausência da fonte nunca vira um falso NAO.
    if (!client[sourceField] && evidence.checked[sourceField]) {
      prefill[targetKey] = "NAO";
      audit[targetField] = {
        status: "NAO",
        evidenceSource: evidence.checked[sourceField],
      };
    }
  }

  mapField("website", "presencaDigital.site", "site");
  mapField("instagram", "presencaDigital.instagram", "instagram");
  mapField("facebook", "presencaDigital.facebook", "facebook");
  mapField("whatsapp", "atendimento.whatsappComercial", "whatsappComercial");

  return { prefill, audit };
}

async function applyProspectDiagnosisPrefill(
  company: ProspectCompany,
  client: Pick<ClientDTO, "website" | "instagram" | "facebook" | "whatsapp">,
  dealId: string,
  evidence: ProspectImportEvidence,
  userId?: string,
): Promise<DiagnosisPrefillAudit> {
  const plan = buildProspectDiagnosisPrefill(company, evidence, client);
  if (Object.keys(plan.prefill).length === 0) return {};

  const applied = await prefillDealDigitalPresence(
    dealId,
    plan.prefill,
    userId,
  );
  return Object.fromEntries(
    applied.appliedFields.flatMap((field) => {
      const entry = plan.audit[field];
      return entry ? [[field, entry]] : [];
    }),
  ) as DiagnosisPrefillAudit;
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

  const evidenceByCompany = collectImportEvidence(
    await prisma.prospectEvent.findMany({
      where: { companyId: { in: companies.map((company) => company.id) } },
      orderBy: { createdAt: "asc" },
      select: { companyId: true, payload: true },
    }),
  );

  const results: ImportResult[] = [];

  for (const company of companies) {
    const evidence = evidenceByCompany.get(company.id) ?? {
      checked: {},
      sources: {},
    };
    // Idempotência: reimportar uma empresa já convertida não cria Deal
    // duplicado. Ainda tenta complementar campos nulos do diagnóstico caso
    // uma evidência nova tenha sido coletada desde a primeira importação.
    if (company.status === "CONVERTIDA" && company.convertedClientId) {
      const [existingDeal, existingClient] = await Promise.all([
        prisma.deal.findFirst({
          where: { tenantId, space, clientId: company.convertedClientId },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        }),
        prisma.client.findFirst({
          where: {
            id: company.convertedClientId,
            tenantId,
            space,
            deletedAt: null,
          },
          select: {
            website: true,
            instagram: true,
            facebook: true,
            whatsapp: true,
          },
        }),
      ]);
      if (existingDeal && existingClient) {
        const diagnosisPrefill = await applyProspectDiagnosisPrefill(
          company,
          existingClient,
          existingDeal.id,
          evidence,
          userId,
        );
        if (Object.keys(diagnosisPrefill).length > 0) {
          await prisma.prospectEvent.create({
            data: {
              companyId: company.id,
              type: "diagnostico_prepreenchido",
              message: "Diagnóstico do CRM complementado na reimportação.",
              payload: {
                source: "PROSPECT_IMPORT",
                fields: diagnosisPrefillAuditJson(diagnosisPrefill),
                dealId: existingDeal.id,
              },
              createdById: userId ?? null,
            },
          });
        }
      }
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

      // Chave de identidade da empresa no CRM: com ela, a busca não recoleta
      // este cliente mesmo depois que a prospecção for excluída. Só preenche
      // quando vazio — nunca troca o lugar de um cliente já vinculado.
      const placeId =
        company.source === "GOOGLE_MAPS_SCRAPER"
          ? googleMapsPlaceId(company.externalId)
          : null;
      if (placeId) {
        await prisma.client.updateMany({
          where: { id: client.id, tenantId, space, googleMapsPlaceId: null },
          data: { googleMapsPlaceId: placeId },
        });
      }

      const deal = await createDeal(
        {
          title: company.name,
          clientId: client.id,
          source: "Prospecção Google Maps",
        },
        userId,
        space,
      );

      const diagnosisPrefill = await applyProspectDiagnosisPrefill(
        company,
        client,
        deal.id,
        evidence,
        userId,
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
          payload: {
            clientId: client.id,
            dealId: deal.id,
            ...(Object.keys(diagnosisPrefill).length > 0
              ? {
                  diagnosisPrefill: {
                    source: "PROSPECT_IMPORT",
                    fields: diagnosisPrefillAuditJson(diagnosisPrefill),
                  },
                }
              : {}),
          },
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

/** Status que o "Importar todos" pula: já está no CRM, ou alguém descartou. */
const SKIPPED_BY_IMPORT_ALL = new Set(["CONVERTIDA", "DESCARTADA"]);

/**
 * "Importar todos" de uma busca: importa as empresas que a tela de
 * Resultados mostra para esta execução — a mesma lista de
 * `listScrapeCompanies`, montada aqui no servidor com escopo de tenant e
 * espaço. Pula as já convertidas e as descartadas; o resto segue as regras
 * do import manual (dedup, falha isolada por empresa, idempotência).
 *
 * Busca ainda em andamento é recusada: o worker continua anexando empresas,
 * e "todos" viraria "os que chegaram até o clique".
 */
export async function importScrapeJobToCrm(
  jobId: string,
  userId?: string,
): Promise<ImportResult[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const job = await prisma.prospectScrapeJob.findFirst({
    where: { id: jobId, tenantId, space },
    select: { status: true },
  });
  if (!job) throw new NotFoundError("Busca não encontrada.");
  if (job.status === "AGENDADO" || job.status === "PROCESSANDO") {
    throw new ConflictError(
      "A busca ainda está em andamento. Aguarde terminar para importar todos.",
    );
  }

  const companies = await listScrapeCompanies({ jobId });
  const ids = companies
    .filter((company) => !SKIPPED_BY_IMPORT_ALL.has(company.status))
    .map((company) => company.id);
  if (ids.length === 0) return [];
  return importScrapeCompaniesToCrm(ids, userId);
}

/**
 * "Importar todas as buscas": o mesmo que `importScrapeJobToCrm`, para todas
 * as execuções do espaço que já terminaram (concluídas, com falha ou
 * canceladas — o que o worker já coletou continua valendo). As que ainda
 * estão rodando ficam de fora e entram numa próxima vez. Uma empresa que
 * aparece em mais de uma busca é importada uma vez só.
 */
export async function importAllScrapeJobsToCrm(
  userId?: string,
): Promise<ImportResult[]> {
  const tenantId = await getCurrentTenantId();
  const space = await getActiveSpaceId();
  const jobs = await prisma.prospectScrapeJob.findMany({
    where: {
      tenantId,
      space,
      status: { notIn: ["AGENDADO", "PROCESSANDO"] },
      resultCount: { gt: 0 },
    },
    select: { id: true },
  });

  const ids = new Set<string>();
  for (const job of jobs) {
    const companies = await listScrapeCompanies({ jobId: job.id });
    for (const company of companies) {
      if (!SKIPPED_BY_IMPORT_ALL.has(company.status)) ids.add(company.id);
    }
  }
  if (ids.size === 0) return [];
  return importScrapeCompaniesToCrm([...ids], userId);
}
