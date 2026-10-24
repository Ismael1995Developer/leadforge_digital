/**
 * Repair de dados de produção causado pelo histórico de `prisma db push`
 * (produção nunca rodou o DML embutido em `Back_end/database/migrations/*`, só o DDL —
 * ver auditoria da transição pra `migrate deploy`). Cobre as 9 migrations com
 * INSERT/UPDATE identificadas na auditoria, até `20260820021251_notification_email_delivery`
 * (as migrations de Telegram são só locais nesta branch e ficam de fora).
 *
 * NÃO é uma migration Prisma — é reconciliação de DADOS, roda fora do fluxo
 * `migrate deploy`/`migrate resolve`. Reaproveita o SQL das migrations
 * originais; onde uma migration original assumia rodar UMA VEZ contra uma
 * tabela vazia (sem guarda de "já existe"), este script adiciona a guarda
 * necessária pra ser seguro rodar mais de uma vez em produção sem sobrescrever
 * dado já reconciliado ou editado manualmente depois (documentado em cada fase
 * abaixo com "guarda adicionada").
 *
 * Dois modos:
 *   npx tsx scripts/repair-production-data.ts --check   (só leitura, mostra gaps)
 *   npx tsx scripts/repair-production-data.ts --apply    (executa, fase por fase)
 *
 * Cada fase roda na SUA PRÓPRIA transação (nunca uma transação única pra tudo)
 * — uma fase com problema não derruba as fases já aplicadas antes dela, e
 * falha em qualquer fase interrompe o `--apply` (as fases seguintes não rodam).
 * Log de cada fase é só contagem (antes/depois/afetados/duração) — nunca nome,
 * e-mail, telefone ou conteúdo de mensagem.
 *
 * SitePackage: os 6 pacotes públicos conhecidos (seed original) são
 * reconstruídos com id determinístico e `placements` definido explicitamente
 * pela intenção original — a antiga coluna `page`, fonte do backfill de
 * `placements` na migration `site_package_placements`, já foi removida do
 * schema, então não há mais como reconstruir `placements` de uma linha
 * desconhecida a partir dela. Linhas fora dos 6 ids conhecidos só são
 * reportadas (contagem de `placements` vazio), nunca alteradas.
 *
 * Backfills externos (`backfill-workschedule-space-fase1/2.ts`,
 * `backfill-recurring-group-id.ts`) são só AUDITADOS aqui (contagem do gap) —
 * este script não os executa; rodar cada um manualmente, na ordem documentada
 * no cabeçalho de cada arquivo, depois de confirmar o repair abaixo.
 *
 * Não roda migration nenhuma, não faz `migrate resolve`, não altera schema.
 */
import crypto from "crypto";
import { pathToFileURL } from "url";
import { prisma } from "@backend/lib/prisma";
import { Prisma } from "@prisma/client";
import { SPACE_IDS, isSpaceId } from "@backend/lib/spaces/config";

export type RepairMode = "check" | "apply";

export interface PhaseOutcome {
  phase: string;
  before: number;
  after: number;
  affected: number;
  durationMs: number;
  error?: string;
}

export interface RepairRunResult {
  mode: RepairMode;
  outcomes: PhaseOutcome[];
  /** Id da fase que falhou — presente só quando `--apply` foi interrompido. */
  failedAt?: string;
}

export interface PhaseDef {
  id: string;
  label: string;
  /** Conta quantas linhas ainda faltam reconciliar (nunca escreve). */
  gap: (db: Prisma.TransactionClient) => Promise<number>;
  /** Executa o DML idempotente da fase; devolve quantas linhas afetou. */
  apply: (db: Prisma.TransactionClient) => Promise<number>;
}

function deterministicId(prefix: string, seed: string): string {
  return `${prefix}_${crypto.createHash("md5").update(seed).digest("hex").slice(0, 24)}`;
}

// ---------------------------------------------------------------------------
// Fase 1 — Tenant / TenantMembership
// (Back_end/database/migrations/20260729210000_phase1_channel_foundation)
// ---------------------------------------------------------------------------

async function gapTenantMemberships(
  db: Prisma.TransactionClient,
): Promise<number> {
  const leadforge = await db.tenant.count({ where: { id: "leadforge" } });
  const [legacy] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM (
      SELECT DISTINCT "tenantId" FROM "WaChat" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
      UNION
      SELECT DISTINCT "tenantId" FROM "WaContact" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
      UNION
      SELECT DISTINCT "tenantId" FROM "Proposal" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
    ) t
    WHERE NOT EXISTS (SELECT 1 FROM "Tenant" te WHERE te."id" = t."tenantId")
  `;
  const [memberships] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "User" u
    WHERE NOT EXISTS (
      SELECT 1 FROM "TenantMembership" tm
      WHERE tm."tenantId" = 'leadforge' AND tm."userId" = u."id"
    )
  `;
  return (leadforge === 0 ? 1 : 0) + legacy.n + memberships.n;
}

async function applyTenantMemberships(
  db: Prisma.TransactionClient,
): Promise<number> {
  let affected = 0;
  affected += await db.$executeRaw`
    INSERT INTO "Tenant" ("id", "slug", "name", "active", "aiEnabled", "aiAutoReplyEnabled", "createdAt", "updatedAt")
    VALUES ('leadforge', 'leadforge', 'LeadForge', true, false, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("id") DO NOTHING
  `;
  affected += await db.$executeRaw`
    WITH legacy_tenants AS (
      SELECT DISTINCT "tenantId" FROM "WaChat" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
      UNION
      SELECT DISTINCT "tenantId" FROM "WaContact" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
      UNION
      SELECT DISTINCT "tenantId" FROM "Proposal" WHERE "tenantId" IS NOT NULL AND "tenantId" <> ''
    )
    INSERT INTO "Tenant" ("id", "slug", "name", "active", "aiEnabled", "aiAutoReplyEnabled", "createdAt", "updatedAt")
    SELECT t."tenantId", t."tenantId", t."tenantId", true, false, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM legacy_tenants t
    ON CONFLICT ("id") DO NOTHING
  `;
  affected += await db.$executeRaw`
    INSERT INTO "TenantMembership" ("id", "tenantId", "userId", "role", "active", "createdAt", "updatedAt")
    SELECT
      'tm_' || substr(md5('leadforge:' || u."id"), 1, 24),
      'leadforge',
      u."id",
      CASE WHEN u."role" = 'admin' THEN 'owner' ELSE 'member' END,
      u."active",
      CURRENT_TIMESTAMP,
      CURRENT_TIMESTAMP
    FROM "User" u
    ON CONFLICT ("tenantId", "userId") DO NOTHING
  `;
  return affected;
}

// ---------------------------------------------------------------------------
// Fase 2 — ChannelAccount / Contact / Conversation / Message legados
// ---------------------------------------------------------------------------

async function gapChannelLegacy(db: Prisma.TransactionClient): Promise<number> {
  const [accounts] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM (
      SELECT DISTINCT "tenantId", "space" FROM "WaChat"
      UNION SELECT DISTINCT "tenantId", "space" FROM "WaContact"
      UNION SELECT DISTINCT "tenantId", "space" FROM "WaInboxConversation"
    ) a
    WHERE NOT EXISTS (
      SELECT 1 FROM "ChannelAccount" ca
      WHERE ca."provider" = 'WHATSAPP_GATEWAY' AND ca."externalId" = a."space"
    )
  `;
  const [contacts] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "WaContact" w
    JOIN "ChannelAccount" a
      ON a."tenantId" = w."tenantId" AND a."space" = w."space" AND a."provider" = 'WHATSAPP_GATEWAY'
    WHERE NOT EXISTS (
      SELECT 1 FROM "Contact" c WHERE c."channelAccountId" = a."id" AND c."externalId" = w."jid"
    )
  `;
  const [conversations] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "WaChat" w
    JOIN "ChannelAccount" a
      ON a."tenantId" = w."tenantId" AND a."space" = w."space" AND a."provider" = 'WHATSAPP_GATEWAY'
    WHERE NOT EXISTS (
      SELECT 1 FROM "Conversation" c WHERE c."channelAccountId" = a."id" AND c."externalId" = w."jid"
    )
  `;
  const [messages] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "WaMessage" w
    JOIN "Conversation" c ON c."tenantId" = w."tenantId" AND c."space" = w."space" AND c."externalId" = w."chatJid"
    WHERE NOT EXISTS (
      SELECT 1 FROM "Message" m WHERE m."conversationId" = c."id" AND m."externalId" = w."waMessageId"
    )
  `;
  return accounts.n + contacts.n + conversations.n + messages.n;
}

async function applyChannelLegacy(
  db: Prisma.TransactionClient,
): Promise<number> {
  let affected = 0;
  affected += await db.$executeRaw`
    WITH legacy_accounts AS (
      SELECT DISTINCT "tenantId", "space" FROM "WaChat"
      UNION SELECT DISTINCT "tenantId", "space" FROM "WaContact"
      UNION SELECT DISTINCT "tenantId", "space" FROM "WaInboxConversation"
    )
    INSERT INTO "ChannelAccount" ("id", "tenantId", "space", "channel", "provider", "externalId", "displayName", "active", "createdAt", "updatedAt")
    SELECT
      'ca_' || substr(md5(a."tenantId" || ':' || a."space"), 1, 24),
      a."tenantId", a."space", 'WHATSAPP'::"ChannelType", 'WHATSAPP_GATEWAY'::"ChannelProviderType",
      a."space", a."space", true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM legacy_accounts a
    ON CONFLICT ("provider", "externalId") DO NOTHING
  `;
  affected += await db.$executeRaw`
    INSERT INTO "Contact" ("id", "tenantId", "space", "channelAccountId", "externalId", "name", "phone", "clientId", "legacyWaContactId", "createdAt", "updatedAt")
    SELECT
      'ct_' || substr(md5(w."id"), 1, 24), w."tenantId", w."space", a."id", w."jid",
      COALESCE(w."name", w."notify"), split_part(w."jid", '@', 1), w."clientId", w."id", w."createdAt", w."updatedAt"
    FROM "WaContact" w
    JOIN "ChannelAccount" a
      ON a."tenantId" = w."tenantId" AND a."space" = w."space" AND a."provider" = 'WHATSAPP_GATEWAY'::"ChannelProviderType"
    ON CONFLICT ("channelAccountId", "externalId") DO NOTHING
  `;
  affected += await db.$executeRaw`
    INSERT INTO "Conversation" ("id", "tenantId", "space", "channelAccountId", "contactId", "externalId", "subject", "status", "unreadCount", "lastMessageAt", "legacyWaChatId", "createdAt", "updatedAt")
    SELECT
      'cv_' || substr(md5(w."id"), 1, 24), w."tenantId", w."space", a."id", c."id", w."jid",
      COALESCE(w."customName", w."name"),
      CASE WHEN i."status" = 'encerrado' THEN 'CLOSED'::"ChannelConversationStatus"
           WHEN i."status" = 'pendente' THEN 'PENDING'::"ChannelConversationStatus"
           ELSE 'OPEN'::"ChannelConversationStatus" END,
      w."unread", w."lastMessageAt", w."id", w."createdAt", w."updatedAt"
    FROM "WaChat" w
    JOIN "ChannelAccount" a
      ON a."tenantId" = w."tenantId" AND a."space" = w."space" AND a."provider" = 'WHATSAPP_GATEWAY'::"ChannelProviderType"
    LEFT JOIN "Contact" c ON c."channelAccountId" = a."id" AND c."externalId" = w."jid"
    LEFT JOIN "WaInboxConversation" i ON i."tenantId" = w."tenantId" AND i."space" = w."space" AND i."chatJid" = w."jid"
    ON CONFLICT ("channelAccountId", "externalId") DO NOTHING
  `;
  affected += await db.$executeRaw`
    INSERT INTO "Message" ("id", "tenantId", "space", "channelAccountId", "conversationId", "externalId", "direction", "sentAt", "text", "type", "deliveryStatus", "payload", "legacyWaMessageId", "createdAt", "updatedAt")
    SELECT
      'msg_' || substr(md5(w."id"), 1, 24), w."tenantId", w."space", c."channelAccountId", c."id", w."waMessageId",
      CASE WHEN w."fromMe" THEN 'OUTBOUND'::"ChannelMessageDirection" ELSE 'INBOUND'::"ChannelMessageDirection" END,
      w."timestamp", w."text", w."type",
      CASE
        WHEN COALESCE(w."ackStatus", 0) >= 4 THEN 'READ'::"ChannelDeliveryStatus"
        WHEN COALESCE(w."ackStatus", 0) = 3 THEN 'DELIVERED'::"ChannelDeliveryStatus"
        WHEN COALESCE(w."ackStatus", 0) = 2 THEN 'SENT'::"ChannelDeliveryStatus"
        WHEN COALESCE(w."ackStatus", 0) = 1 THEN 'PENDING'::"ChannelDeliveryStatus"
        ELSE 'UNKNOWN'::"ChannelDeliveryStatus"
      END,
      jsonb_build_object('mimetype', w."mimetype", 'fileName', w."fileName", 'quotedId', w."quotedId", 'deleted', w."deleted"),
      w."id", w."createdAt", w."updatedAt"
    FROM "WaMessage" w
    JOIN "Conversation" c ON c."tenantId" = w."tenantId" AND c."space" = w."space" AND c."externalId" = w."chatJid"
    ON CONFLICT ("conversationId", "externalId") DO NOTHING
  `;
  return affected;
}

// ---------------------------------------------------------------------------
// Fase 3 — SLA de WaInboxConversation
// Guarda ADICIONADA (não existe na migration original, que rodava uma vez só):
// `c."firstInboundAt" IS NULL` — sem isso, rodar de novo sempre recomputaria
// (e re-tocaria) toda conversa, mesmo já reconciliada ou ajustada manualmente.
// ---------------------------------------------------------------------------

async function gapSla(db: Prisma.TransactionClient): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "WaInboxConversation" c
    WHERE c."firstInboundAt" IS NULL
      AND EXISTS (
        SELECT 1 FROM "WaMessage" m
        WHERE m."tenantId" = c."tenantId" AND m."space" = c."space" AND m."chatJid" = c."chatJid" AND m."fromMe" = false
      )
  `;
  return row.n;
}

async function applySla(db: Prisma.TransactionClient): Promise<number> {
  return db.$executeRaw`
    WITH first_inbound AS (
      SELECT "tenantId", "space", "chatJid", MIN("timestamp") AS "at"
      FROM "WaMessage"
      WHERE "fromMe" = false
      GROUP BY "tenantId", "space", "chatJid"
    ),
    first_response AS (
      SELECT m."tenantId", m."space", m."chatJid", MIN(m."timestamp") AS "at"
      FROM "WaMessage" m
      JOIN first_inbound i ON i."tenantId" = m."tenantId" AND i."space" = m."space" AND i."chatJid" = m."chatJid"
      WHERE m."fromMe" = true AND m."timestamp" >= i."at"
      GROUP BY m."tenantId", m."space", m."chatJid"
    )
    UPDATE "WaInboxConversation" c
    SET
      "firstInboundAt" = i."at",
      "firstResponseAt" = r."at",
      "firstResponseDueAt" = i."at" + make_interval(mins => COALESCE(s."firstResponseSlaMinutes", 30)),
      "resolutionDueAt" = i."at" + make_interval(mins => COALESCE(s."resolutionSlaMinutes", 1440))
    FROM first_inbound i
    LEFT JOIN first_response r ON r."tenantId" = i."tenantId" AND r."space" = i."space" AND r."chatJid" = i."chatJid"
    LEFT JOIN "WaInboxSettings" s ON s."tenantId" = i."tenantId" AND s."space" = i."space"
    WHERE c."tenantId" = i."tenantId" AND c."space" = i."space" AND c."chatJid" = i."chatJid"
      AND c."firstInboundAt" IS NULL
  `;
}

// ---------------------------------------------------------------------------
// Fase 4 — WaDepartment (Back_end/database/migrations/20260805052935_wa_department)
// ---------------------------------------------------------------------------

async function gapWaDepartment(db: Prisma.TransactionClient): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n
    FROM "WaInboxSettings" s, unnest(s."departments") WITH ORDINALITY AS t("slug", "ord")
    WHERE s."departments" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "WaDepartment" d WHERE d."tenantId" = s."tenantId" AND d."space" = s."space" AND d."slug" = t."slug"
      )
  `;
  return row.n;
}

async function applyWaDepartment(
  db: Prisma.TransactionClient,
): Promise<number> {
  return db.$executeRaw`
    INSERT INTO "WaDepartment" ("id", "tenantId", "space", "name", "slug", "order", "active", "isDefault", "createdAt", "updatedAt")
    SELECT
      'dept_' || substr(md5(s."tenantId" || ':' || s."space" || ':' || t."slug"), 1, 24),
      s."tenantId", s."space",
      CASE t."slug"
        WHEN 'comercial' THEN 'Comercial'
        WHEN 'suporte' THEN 'Suporte'
        WHEN 'financeiro' THEN 'Financeiro'
        ELSE initcap(replace(t."slug", '_', ' '))
      END,
      t."slug", t."ord" - 1, true, t."ord" = 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM "WaInboxSettings" s, unnest(s."departments") WITH ORDINALITY AS t("slug", "ord")
    WHERE s."departments" IS NOT NULL
    ON CONFLICT ("tenantId", "space", "slug") DO NOTHING
  `;
}

// ---------------------------------------------------------------------------
// Fase 5 — Pipeline / PipelineStage
// (crm_fase2_pipelines_catalogo + as 2 etapas extras de site_packages)
// ---------------------------------------------------------------------------

// Fase 9-PR3 (Prospecção/Aquisição Digital, migration 20260831135730):
// atualizado pra refletir a estrutura ATUAL do pipeline default — 9 etapas
// (não mais 7 + "2 extras"), Contato→Abordagem e Negociação→Renegociação
// renomeadas, Qualificação/Negociação(pré-proposta) novas. Checkout
// iniciado/Teste 7 dias SAÍRAM desta lista de propósito: depois da migration
// 20260831135730 elas pertencem ao pipeline "Aquisição Digital", não mais ao
// default — manter aqui faria este repair RECRIAR as duas no pipeline errado
// (duplicando o que a migration nova já moveu) pra qualquer tenant que passe
// por esta fase depois dela. Esta fase cobre só o "core" de 9 etapas que todo
// pipeline default sempre teve, igual antes.
const PROSPECTION_STAGES = [
  ["Novo Lead", "novo_lead", "#f97316", "NEW_LEAD", 0],
  ["Abordagem", "abordagem", "#38bdf8", "CONTACTED", 1],
  ["Diagnóstico", "diagnostico", "#a78bfa", "DIAGNOSIS", 2],
  ["Qualificação", "qualificacao", "#2dd4bf", "DIAGNOSIS", 3],
  ["Negociação", "negociacao", "#fdba74", "NEGOTIATION", 4],
  ["Proposta Enviada", "proposta_enviada", "#fbbf24", "PROPOSAL_SENT", 5],
  ["Renegociação", "renegociacao", "#fb923c", "NEGOTIATION", 6],
  ["Fechado", "fechado", "#34d399", "WON", 7],
  ["Perdido", "perdido", "#f87171", "LOST", 8],
] as const;

async function gapPipelines(db: Prisma.TransactionClient): Promise<number> {
  const [pipelines] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(DISTINCT ("tenantId", "space"))::int AS n FROM "Deal" d
    WHERE NOT EXISTS (
      SELECT 1 FROM "Pipeline" p WHERE p."tenantId" = d."tenantId" AND p."space" = d."space" AND p."isDefault" = true
    )
  `;
  const [stages] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "Pipeline" p
    CROSS JOIN (VALUES ('novo_lead'), ('abordagem'), ('diagnostico'), ('qualificacao'), ('negociacao'),
                        ('proposta_enviada'), ('renegociacao'), ('fechado'), ('perdido')) AS s(slug)
    WHERE p."isDefault" = true
      AND NOT EXISTS (SELECT 1 FROM "PipelineStage" ps WHERE ps."pipelineId" = p."id" AND ps."slug" = s.slug)
  `;
  return pipelines.n + stages.n;
}

async function applyPipelines(db: Prisma.TransactionClient): Promise<number> {
  let affected = 0;
  // Guarda ADICIONADA (não existia na migration original): além do
  // ON CONFLICT("id"), exige que NENHUM default já exista pro (tenantId,
  // space) — sem isso, um Pipeline default criado pelo app de verdade (id
  // cuid comum, não o md5 determinístico daqui) não colide no "id" e este
  // INSERT criaria um 2º default silenciosamente (sem erro, mas duplicado).
  affected += await db.$executeRaw`
    INSERT INTO "Pipeline" ("id", "tenantId", "space", "name", "isDefault", "order", "active", "createdAt", "updatedAt")
    SELECT DISTINCT
      'pipe_' || substr(md5(d."tenantId" || ':' || d."space" || ':default'), 1, 24),
      d."tenantId", d."space", 'Prospecção', true, 0, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM "Deal" d
    WHERE NOT EXISTS (
      SELECT 1 FROM "Pipeline" existing
      WHERE existing."tenantId" = d."tenantId" AND existing."space" = d."space" AND existing."isDefault" = true
    )
    ON CONFLICT ("id") DO NOTHING
  `;
  // ON CONFLICT na chave REAL do schema (pipelineId, slug) — não só "id":
  // um PipelineStage pro mesmo (pipelineId, slug) já pode existir com um id
  // comum (cuid, criado pelo app de verdade), que nunca colide com o "id"
  // md5 determinístico daqui — sem isso, o INSERT falha com 23505 em vez de
  // ser ignorado (é o que quebrava a suíte completa em CI: outro arquivo de
  // teste já tinha criado o Pipeline/PipelineStage "de verdade").
  for (const [name, slug, color, category, ord] of PROSPECTION_STAGES) {
    affected += await db.$executeRaw`
      INSERT INTO "PipelineStage" ("id", "pipelineId", "name", "slug", "color", "category", "order", "isInitial", "active", "createdAt", "updatedAt")
      SELECT
        'stg_' || substr(md5(p."id" || ':' || ${slug}), 1, 24),
        p."id", ${name}, ${slug}, ${color}, ${category}::"DealStage", ${ord}, ${ord === 0}, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM "Pipeline" p
      WHERE p."isDefault" = true
      ON CONFLICT ("pipelineId", "slug") DO NOTHING
    `;
  }
  return affected;
}

// ---------------------------------------------------------------------------
// Fase 6 — Deal.pipelineId / Deal.stageId
// (guarda `d."pipelineId" IS NULL` já existia na migration original)
// ---------------------------------------------------------------------------

async function gapDealLink(db: Prisma.TransactionClient): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "Deal" d
    WHERE d."pipelineId" IS NULL
      AND EXISTS (
        SELECT 1 FROM "Pipeline" p
        JOIN "PipelineStage" ps ON ps."pipelineId" = p."id"
        WHERE p."tenantId" = d."tenantId" AND p."space" = d."space" AND p."isDefault" = true AND ps."category" = d."stage"
      )
  `;
  return row.n;
}

async function applyDealLink(db: Prisma.TransactionClient): Promise<number> {
  return db.$executeRaw`
    UPDATE "Deal" d
    SET "pipelineId" = p."id", "stageId" = ps."id"
    FROM "Pipeline" p, "PipelineStage" ps
    WHERE ps."pipelineId" = p."id"
      AND ps."category" = d."stage"
      AND p."tenantId" = d."tenantId" AND p."space" = d."space" AND p."isDefault" = true
      AND d."pipelineId" IS NULL
  `;
}

// ---------------------------------------------------------------------------
// Fase 7 — CrmCatalogItem (catálogo inicial de objeções/motivos/tags)
// ---------------------------------------------------------------------------

const CATALOG_SEED = [
  ["OBJECTION", "Preço", "preco", 0],
  ["OBJECTION", "Sem orçamento", "sem_orcamento", 1],
  ["OBJECTION", "Sem prioridade", "sem_prioridade", 2],
  ["OBJECTION", "Já possui fornecedor", "ja_possui_fornecedor", 3],
  ["OBJECTION", "Precisa falar com sócio", "precisa_falar_com_socio", 4],
  ["OBJECTION", "Sem retorno", "sem_retorno", 5],
  ["LOSS_REASON", "Preço", "preco", 0],
  ["LOSS_REASON", "Concorrente", "concorrente", 1],
  ["LOSS_REASON", "Sem orçamento", "sem_orcamento", 2],
  ["LOSS_REASON", "Sem retorno", "sem_retorno", 3],
  ["LOSS_REASON", "Projeto adiado", "projeto_adiado", 4],
  ["LOSS_REASON", "Não possui perfil", "nao_possui_perfil", 5],
  ["TAG", "Prioridade", "prioridade", 0],
  ["TAG", "Indicação", "indicacao", 1],
] as const;

async function gapCrmCatalog(db: Prisma.TransactionClient): Promise<number> {
  let gap = 0;
  const defaults = await db.$queryRaw<{ tenantId: string; space: string }[]>`
    SELECT DISTINCT "tenantId", "space" FROM "Pipeline" WHERE "isDefault" = true
  `;
  for (const { tenantId, space } of defaults) {
    for (const [kind, , slug] of CATALOG_SEED) {
      const existing = await db.crmCatalogItem.count({
        where: {
          tenantId,
          space,
          kind: kind as "OBJECTION" | "LOSS_REASON" | "TAG",
          slug,
        },
      });
      if (existing === 0) gap++;
    }
  }
  return gap;
}

async function applyCrmCatalog(db: Prisma.TransactionClient): Promise<number> {
  let affected = 0;
  // Mesmo motivo do ON CONFLICT em applyPipelines: a chave REAL do schema é
  // (tenantId, space, kind, slug), não "id" — um item já criado pelo app de
  // verdade (id cuid comum) não colide no "id" md5 determinístico daqui.
  for (const [kind, name, slug, ord] of CATALOG_SEED) {
    affected += await db.$executeRaw`
      INSERT INTO "CrmCatalogItem" ("id", "tenantId", "space", "kind", "name", "slug", "order", "active", "createdAt", "updatedAt")
      SELECT
        'cat_' || substr(md5(p."tenantId" || ':' || p."space" || ':' || ${kind} || ':' || ${slug}), 1, 24),
        p."tenantId", p."space", ${kind}::"CrmCatalogKind", ${name}, ${slug}, ${ord}, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      FROM (SELECT DISTINCT "tenantId", "space" FROM "Pipeline" WHERE "isDefault" = true) p
      ON CONFLICT ("tenantId", "space", "kind", "slug") DO NOTHING
    `;
  }
  return affected;
}

// ---------------------------------------------------------------------------
// Fase 8 — SitePackage (os 6 pacotes públicos conhecidos, ids determinísticos)
// `placements` definido explicitamente (a coluna `page` original já foi
// removida do schema — ver docstring do arquivo). Linhas fora destes 6 ids
// NUNCA são tocadas; só reportadas (ver `countUnknownEmptyPlacements`).
// ---------------------------------------------------------------------------

interface KnownSitePackage {
  id: string;
  category: "WHATSAPP_IA" | "PACOTES_DIGITAIS";
  placements: ("WHATSAPP_AI" | "PACKAGES")[];
  name: string;
  slug: string;
  shortDescription: string;
  priceOverride: number | null;
  pricePerUser: number | null;
  minUsers: number | null;
  priceNote: string | null;
  badge: string | null;
  highlighted: boolean;
  ctaLabel: string;
  ctaType: "TRIAL" | "PROPOSAL";
  destinationUrl: string | null;
  trialDays: number | null;
  benefits: string[];
  tools: string[];
  composition: { label: string; value: number }[];
  sortOrder: number;
}

const KNOWN_SITE_PACKAGES: KnownSitePackage[] = [
  {
    id: deterministicId("sitepkg", "leadforge:marketing:leadforge-operations"),
    category: "WHATSAPP_IA",
    placements: ["WHATSAPP_AI"],
    name: "LeadForge Operations",
    slug: "leadforge-operations",
    shortDescription: "Para organizar o atendimento e o comercial no WhatsApp.",
    priceOverride: 60.0,
    pricePerUser: 24.0,
    minUsers: 1,
    priceNote: "a partir de, 1 usuário",
    badge: null,
    highlighted: false,
    ctaLabel: "Testar 7 dias grátis",
    ctaType: "TRIAL",
    destinationUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Operations",
    trialDays: 7,
    benefits: [
      "WhatsApp, funil de vendas e contatos centralizados",
      "Gestão de redes sociais e de conversões",
      "Tarefas e produtos para organizar a operação",
    ],
    tools: [
      "WhatsApp integrado",
      "Gestão de redes sociais",
      "Gestão de conversões",
      "Catálogo de produtos",
      "Tarefas e equipe",
      "Funil de vendas",
      "Contatos e CRM",
    ],
    composition: [
      { label: "Gestão de conversões", value: 24 },
      { label: "Gestão de redes sociais", value: 12 },
    ],
    sortOrder: 0,
  },
  {
    id: deterministicId("sitepkg", "leadforge:marketing:leadforge-growth"),
    category: "WHATSAPP_IA",
    placements: ["WHATSAPP_AI"],
    name: "LeadForge Growth",
    slug: "leadforge-growth",
    shortDescription: "Para escalar vendas com IA atendendo no WhatsApp.",
    priceOverride: 120.0,
    pricePerUser: 24.0,
    minUsers: 1,
    priceNote: "a partir de, 1 usuário",
    badge: null,
    highlighted: false,
    ctaLabel: "Testar 7 dias grátis",
    ctaType: "TRIAL",
    destinationUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Growth",
    trialDays: 7,
    benefits: [
      "Agente de IA que responde e qualifica leads sozinho",
      "Gestão de conversões e funil de vendas",
      "Ideal para quem recebe muito contato no WhatsApp",
    ],
    tools: [
      "WhatsApp integrado",
      "Agente de IA",
      "Gestão de conversões",
      "Catálogo de produtos",
      "Tarefas e equipe",
      "Funil de vendas",
      "Contatos e CRM",
    ],
    composition: [
      { label: "Agente de IA", value: 72 },
      { label: "Gestão de conversões", value: 24 },
    ],
    sortOrder: 1,
  },
  {
    id: deterministicId("sitepkg", "leadforge:marketing:leadforge-presence"),
    category: "WHATSAPP_IA",
    placements: ["WHATSAPP_AI"],
    name: "LeadForge Presence",
    slug: "leadforge-presence",
    shortDescription: "A plataforma completa: IA, redes sociais e CRM juntos.",
    priceOverride: 132.0,
    pricePerUser: 24.0,
    minUsers: 1,
    priceNote: "a partir de, 1 usuário",
    badge: "Mais completo",
    highlighted: true,
    ctaLabel: "Testar 7 dias grátis",
    ctaType: "TRIAL",
    destinationUrl:
      "https://crm.leadforgedigital.com.br/enrollment/new?product=LeadForge+Presence",
    trialDays: 7,
    benefits: [
      "Agente de IA atendendo no WhatsApp 24h por dia",
      "Redes sociais + conversões + funil completo",
      "Tudo integrado: nada de leads perdidos",
    ],
    tools: [
      "WhatsApp integrado",
      "Agente de IA",
      "Gestão de conversões",
      "Gestão de redes sociais",
      "Catálogo de produtos",
      "Tarefas e equipe",
      "Funil de vendas",
      "Contatos e CRM",
    ],
    composition: [
      { label: "Agente de IA", value: 72 },
      { label: "Gestão de conversões", value: 24 },
      { label: "Gestão de redes sociais", value: 12 },
    ],
    sortOrder: 2,
  },
  {
    id: deterministicId("sitepkg", "leadforge:marketing:presenca-digital"),
    category: "PACOTES_DIGITAIS",
    placements: ["PACKAGES"],
    name: "Presença Digital",
    slug: "presenca-digital",
    shortDescription: "Para começar a aparecer e atrair com consistência.",
    priceOverride: null,
    pricePerUser: null,
    minUsers: null,
    priceNote: null,
    badge: null,
    highlighted: false,
    ctaLabel: "Solicitar proposta",
    ctaType: "PROPOSAL",
    destinationUrl: null,
    trialDays: null,
    benefits: [
      "Conteúdo e redes sociais",
      "Tráfego básico",
      "Relatório simples",
      "Reunião mensal de acompanhamento",
    ],
    tools: [],
    composition: [],
    sortOrder: 0,
  },
  {
    id: deterministicId("sitepkg", "leadforge:marketing:crescimento-digital"),
    category: "PACOTES_DIGITAIS",
    placements: ["PACKAGES"],
    name: "Crescimento Digital",
    slug: "crescimento-digital",
    shortDescription: "Para gerar leads e organizar o atendimento.",
    priceOverride: null,
    pricePerUser: null,
    minUsers: null,
    priceNote: null,
    badge: null,
    highlighted: true,
    ctaLabel: "Solicitar proposta",
    ctaType: "PROPOSAL",
    destinationUrl: null,
    trialDays: null,
    benefits: [
      "Marketing mensal",
      "Tráfego com otimização contínua",
      "Atendimento e CRM básico",
      "Automações iniciais",
      "Relatórios de resultado",
    ],
    tools: [],
    composition: [],
    sortOrder: 1,
  },
  {
    id: deterministicId("sitepkg", "leadforge:marketing:operacao-digital"),
    category: "PACOTES_DIGITAIS",
    placements: ["PACKAGES"],
    name: "Operação Digital",
    slug: "operacao-digital",
    shortDescription: "Para escalar com processo e melhoria contínua.",
    priceOverride: null,
    pricePerUser: null,
    minUsers: null,
    priceNote: null,
    badge: null,
    highlighted: false,
    ctaLabel: "Solicitar proposta",
    ctaType: "PROPOSAL",
    destinationUrl: null,
    trialDays: null,
    benefits: [
      "Marketing e tráfego completos",
      "CRM e automação estruturados",
      "Atendimento organizado",
      "Relatórios e dados",
      "Otimização e melhoria contínua",
    ],
    tools: [],
    composition: [],
    sortOrder: 2,
  },
];

const COMBO_LINKS = [
  { sitePackageId: KNOWN_SITE_PACKAGES[3].id, comboName: "Presença Digital" },
  {
    sitePackageId: KNOWN_SITE_PACKAGES[4].id,
    comboName: "Crescimento Digital",
  },
  { sitePackageId: KNOWN_SITE_PACKAGES[5].id, comboName: "Operação Digital" },
];

async function gapSitePackages(db: Prisma.TransactionClient): Promise<number> {
  const existing = await db.sitePackage.count({
    where: { id: { in: KNOWN_SITE_PACKAGES.map((p) => p.id) } },
  });
  let gap = KNOWN_SITE_PACKAGES.length - existing;
  for (const link of COMBO_LINKS) {
    const [row] = await db.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM "SitePackage" sp
      JOIN "Combo" c
        ON c."tenantId" = 'leadforge' AND c."space" = 'marketing' AND c."deletedAt" IS NULL AND c."name" = ${link.comboName}
      WHERE sp."id" = ${link.sitePackageId} AND sp."comboId" IS NULL
    `;
    gap += row.n;
  }
  return gap;
}

/** Só leitura, sempre — NUNCA entra na contagem de gap nem é tocado pelo apply. */
export async function countUnknownEmptySitePackagePlacements(): Promise<number> {
  return prisma.sitePackage.count({
    where: {
      id: { notIn: KNOWN_SITE_PACKAGES.map((p) => p.id) },
      placements: { isEmpty: true },
    },
  });
}

async function applySitePackages(
  db: Prisma.TransactionClient,
): Promise<number> {
  const created = await db.sitePackage.createMany({
    data: KNOWN_SITE_PACKAGES.map((p) => ({
      id: p.id,
      tenantId: "leadforge",
      space: "marketing",
      category: p.category,
      placements: p.placements,
      name: p.name,
      slug: p.slug,
      shortDescription: p.shortDescription,
      commercialDescription: null,
      useComboPrice: false,
      priceOverride: p.priceOverride,
      pricePeriod: "MONTHLY",
      pricePerUser: p.pricePerUser,
      minUsers: p.minUsers,
      priceNote: p.priceNote,
      badge: p.badge,
      highlighted: p.highlighted,
      ctaLabel: p.ctaLabel,
      ctaType: p.ctaType,
      destinationUrl: p.destinationUrl,
      trialDays: p.trialDays,
      benefits: p.benefits,
      tools: p.tools,
      composition: p.composition,
      active: true,
      sortOrder: p.sortOrder,
    })),
    skipDuplicates: true,
  });
  let affected = created.count;
  for (const link of COMBO_LINKS) {
    affected += await db.$executeRaw`
      UPDATE "SitePackage" sp
      SET "comboId" = c."id", "useComboPrice" = true
      FROM "Combo" c
      WHERE sp."id" = ${link.sitePackageId}
        AND sp."comboId" IS NULL
        AND c."tenantId" = 'leadforge' AND c."space" = 'marketing' AND c."deletedAt" IS NULL
        AND c."name" = ${link.comboName}
    `;
  }
  return affected;
}

// ---------------------------------------------------------------------------
// Fase 9 — TaskTimeEntry.performedById
// Guarda ADICIONADA (a migration original não tinha, pois a coluna nascia
// 100% nula): `"performedById" IS NULL` — não reescreve uma correção manual
// feita depois.
// ---------------------------------------------------------------------------

async function gapTaskTimeEntry(db: Prisma.TransactionClient): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM "TaskTimeEntry"
    WHERE "executor" = 'HUMAN' AND "createdById" IS NOT NULL AND "performedById" IS NULL
  `;
  return row.n;
}

async function applyTaskTimeEntry(
  db: Prisma.TransactionClient,
): Promise<number> {
  return db.$executeRaw`
    UPDATE "TaskTimeEntry"
    SET "performedById" = "createdById"
    WHERE "executor" = 'HUMAN' AND "createdById" IS NOT NULL AND "performedById" IS NULL
  `;
}

// ---------------------------------------------------------------------------
// Orquestração
// ---------------------------------------------------------------------------

export const PHASES: PhaseDef[] = [
  {
    id: "tenant-memberships",
    label: "Tenant / TenantMembership",
    gap: gapTenantMemberships,
    apply: applyTenantMemberships,
  },
  {
    id: "channel-legacy",
    label: "ChannelAccount / Contact / Conversation / Message",
    gap: gapChannelLegacy,
    apply: applyChannelLegacy,
  },
  {
    id: "sla-wainbox",
    label: "SLA WaInboxConversation",
    gap: gapSla,
    apply: applySla,
  },
  {
    id: "wa-department",
    label: "WaDepartment",
    gap: gapWaDepartment,
    apply: applyWaDepartment,
  },
  {
    id: "pipelines",
    label: "Pipeline / PipelineStage",
    gap: gapPipelines,
    apply: applyPipelines,
  },
  {
    id: "deal-link",
    label: "Deal.pipelineId / Deal.stageId",
    gap: gapDealLink,
    apply: applyDealLink,
  },
  {
    id: "crm-catalog",
    label: "CrmCatalogItem",
    gap: gapCrmCatalog,
    apply: applyCrmCatalog,
  },
  {
    id: "site-packages",
    label: "SitePackage (6 conhecidos)",
    gap: gapSitePackages,
    apply: applySitePackages,
  },
  {
    id: "task-time-entry",
    label: "TaskTimeEntry.performedById",
    gap: gapTaskTimeEntry,
    apply: applyTaskTimeEntry,
  },
];

export async function runRepair(
  mode: RepairMode,
  opts?: { phases?: PhaseDef[] },
): Promise<RepairRunResult> {
  const phases = opts?.phases ?? PHASES;
  const outcomes: PhaseOutcome[] = [];

  for (const phase of phases) {
    const start = Date.now();
    try {
      if (mode === "check") {
        const before = await phase.gap(prisma);
        outcomes.push({
          phase: phase.id,
          before,
          after: before,
          affected: 0,
          durationMs: Date.now() - start,
        });
        continue;
      }

      const result = await prisma.$transaction(
        async (tx) => {
          const before = await phase.gap(tx);
          const affected = await phase.apply(tx);
          const after = await phase.gap(tx);
          return { before, affected, after };
        },
        { timeout: 60_000 },
      );
      outcomes.push({
        phase: phase.id,
        ...result,
        durationMs: Date.now() - start,
      });
    } catch (err) {
      outcomes.push({
        phase: phase.id,
        before: -1,
        after: -1,
        affected: 0,
        durationMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      });
      return { mode, outcomes, failedAt: phase.id };
    }
  }

  return { mode, outcomes };
}

// ---------------------------------------------------------------------------
// Auditoria dos 3 backfills externos (scripts/backfill-*.ts) — só leitura,
// NUNCA executados por este script (rodar manualmente, na ordem documentada
// no cabeçalho de cada arquivo, depois de confirmar o repair acima).
// ---------------------------------------------------------------------------

export interface ExternalBackfillsAudit {
  workscheduleFase1Gap: number;
  workscheduleFase2Gap: number;
  recurringGroupIdGap: number;
}

function resolveTargetSpaceCount(role: string, spaces: string[]): number {
  if (role === "admin") return SPACE_IDS.length;
  return spaces.filter(isSpaceId).length;
}

export async function auditExternalBackfills(): Promise<ExternalBackfillsAudit> {
  const workscheduleFase1Gap = await prisma.workSchedule.count({
    where: { space: null },
  });

  const usersWithSchedule = await prisma.workSchedule.findMany({
    where: { space: { not: null } },
    distinct: ["userId"],
    select: { userId: true },
  });
  let workscheduleFase2Gap = 0;
  for (const { userId } of usersWithSchedule) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, spaces: true },
    });
    if (!user) continue;
    const targetCount = resolveTargetSpaceCount(user.role, user.spaces);
    if (targetCount <= 1) continue;
    const existingCount = await prisma.workSchedule.count({
      where: { userId },
    });
    if (existingCount < targetCount)
      workscheduleFase2Gap += targetCount - existingCount;
  }

  const recurringGroupIdGap = await prisma.invoice.count({
    where: { recurring: true, recurringGroupId: null },
  });

  return { workscheduleFase1Gap, workscheduleFase2Gap, recurringGroupIdGap };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * Nome do banco da conexão atual, extraído da `DATABASE_URL`. Só o nome —
 * usuário e senha nunca saem daqui (isto vai para stdout).
 */
function currentDatabaseName(): string | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try {
    return new URL(url).pathname.replace(/^\//, "") || null;
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const apply = args.includes("--apply");

  if (check === apply) {
    console.error(
      "Uso: npx tsx scripts/repair-production-data.ts --check | --apply",
    );
    process.exitCode = 1;
    return;
  }

  const mode: RepairMode = apply ? "apply" : "check";

  // Este script existe para reparar PRODUÇÃO, então não pode recusar bancos
  // reais — mas também não pode escrever sem que alguém tenha dito, em voz
  // alta, em qual. Ele varre o tenant inteiro, e foi rodando "no banco que
  // estivesse configurado" que o ambiente de desenvolvimento acumulou milhares
  // de linhas de catálogo geradas por teste.
  //
  // `--check` é leitura: só anuncia o alvo. `--apply` escreve: exige
  // `--confirm-database=<nome>` batendo com o banco real da conexão. Um alvo
  // digitado errado vira recusa, não um estrago silencioso.
  const alvo = currentDatabaseName();
  console.log(`[repair] modo=${mode} banco=${alvo ?? "<desconhecido>"}`);

  if (apply) {
    const confirmado = args
      .find((a) => a.startsWith("--confirm-database="))
      ?.slice("--confirm-database=".length)
      .trim();
    if (!confirmado || !alvo || confirmado !== alvo) {
      console.error(
        `[repair] ABORTADO: --apply exige --confirm-database=${alvo ?? "<nome-do-banco>"} ` +
          `para confirmar o alvo. Recebido: ${confirmado ? `"${confirmado}"` : "nada"}.`,
      );
      process.exitCode = 1;
      return;
    }
  }

  const result = await runRepair(mode);
  for (const o of result.outcomes) {
    const durationLabel = `${o.durationMs}ms`;
    if (o.error) {
      console.error(
        `[repair] fase=${o.phase} ERRO="${o.error}" duracao=${durationLabel}`,
      );
      continue;
    }
    console.log(
      `[repair] fase=${o.phase} antes=${o.before} afetados=${o.affected} depois=${o.after} duracao=${durationLabel}`,
    );
  }

  const unknownSitePackages = await countUnknownEmptySitePackagePlacements();
  console.log(
    `[repair] SitePackage desconhecido com placements vazio (não alterado): ${unknownSitePackages}`,
  );

  const external = await auditExternalBackfills();
  console.log(
    `[repair] backfills externos (auditoria, não executados) — workschedule fase1=${external.workscheduleFase1Gap} fase2~=${external.workscheduleFase2Gap} recurringGroupId=${external.recurringGroupIdGap}`,
  );

  if (result.failedAt) {
    console.error(
      `[repair] --apply interrompido na fase "${result.failedAt}".`,
    );
    process.exitCode = 1;
  }
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
