/**
 * Vínculo Cliente LeadForge ↔ Projeto Bolten (PR 2 da integração).
 * `ClientIntegration` com plataforma BOLTEN; `externalId` = project_id.
 *
 * A Bolten continua SOMENTE LEITURA: vincular só lê a lista de projetos, e
 * desvincular nem chama a Bolten — é soft delete local, o projeto lá não muda.
 *
 * Segurança (IDOR / tenant escape), tudo no servidor:
 * - o cliente é carregado por id + tenant + espaço da sessão, nunca do body;
 * - o project_id vindo do navegador só é aceito se estiver na resposta REAL
 *   de `listProjects()` — nome, id digitado ou externalId isolado não bastam;
 * - um projeto pertence a no máximo um cliente ativo (índice parcial
 *   `ClientIntegration_bolten_project_key`) e cada cliente tem no máximo um
 *   vínculo (unique clientId+platform); o banco é o árbitro final da corrida;
 * - log só com id mascarado; a chave nunca sai do adapter.
 *
 * Módulos (Contacts/Opportunities) NÃO são gravados: os valores de `category`
 * que os identificam ainda não foram confirmados no teste real (ver
 * docs/architecture/bolten.md). Só o projeto e quando ele foi validado.
 */

import { Prisma, type IntegrationPlatform } from "@prisma/client";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { logInfo } from "@backend/lib/observability/logger";
import {
  BoltenError,
  getBoltenClient,
  isBoltenId,
  maskBoltenId,
  type BoltenClient,
  type BoltenPage,
  type BoltenProject,
} from "./bolten";

export interface BoltenClientScope {
  tenantId: string;
  space: string;
  clientId: string;
}

/** O que o vínculo usa do adapter — trocável nos testes. */
export type BoltenProjectSource = Pick<
  BoltenClient,
  "isConfigured" | "listProjects"
>;

export interface BoltenLinkDTO {
  projectId: string;
  projectName: string | null;
  /** Quando o projeto foi confirmado na lista real da Bolten. */
  validatedAt: string | null;
}

export interface BoltenStatusDTO {
  /** A LeadForge tem `BOLTEN_API_KEY` no servidor? Só o booleano. */
  configured: boolean;
  link: BoltenLinkDTO | null;
}

export interface BoltenProjectOptionDTO {
  id: string;
  name: string;
  /** THIS = já vinculado a este cliente; OTHER = a outro (indisponível). */
  linkedTo: "THIS" | "OTHER" | null;
}

export interface BoltenProjectListDTO {
  projects: BoltenProjectOptionDTO[];
  /** A Bolten devolveu só parte da lista (sem paginação documentada). */
  truncated: boolean;
  total: number;
}

const PROJECT_TAKEN_MESSAGE =
  "Este projeto Bolten já está vinculado a outro cliente.";

/**
 * Erro do adapter → erro HTTP do sistema, com a mensagem FIXA do adapter
 * (nunca resposta da Bolten). Falha da Bolten nunca é culpa de quem pediu:
 * vira 503, exceto limite (429) e parâmetro recusado (400).
 */
export function boltenErrorToApiError(error: BoltenError): Error {
  if (error.code === "RATE_LIMIT") {
    return new TooManyRequestsError(error.message);
  }
  if (error.code === "VALIDATION_ERROR") {
    return new BadRequestError(error.message);
  }
  return new ServiceUnavailableError(error.message);
}

async function fetchProjects(
  source: BoltenProjectSource,
): Promise<BoltenPage<BoltenProject>> {
  try {
    return await source.listProjects();
  } catch (error) {
    if (error instanceof BoltenError) throw boltenErrorToApiError(error);
    throw error;
  }
}

async function assertClientInScope(scope: BoltenClientScope): Promise<void> {
  const client = await prisma.client.findFirst({
    where: {
      id: scope.clientId,
      tenantId: scope.tenantId,
      space: scope.space,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!client) throw new NotFoundError("Cliente não encontrado.");
}

function findActiveLink(scope: BoltenClientScope) {
  return prisma.clientIntegration.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: "BOLTEN",
      deletedAt: null,
    },
    select: { externalId: true, externalName: true, config: true },
  });
}

function readValidatedAt(config: Prisma.JsonValue): string | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return null;
  }
  const value = (config as Record<string, unknown>).validatedAt;
  return typeof value === "string" ? value : null;
}

function toLinkDTO(
  row: Awaited<ReturnType<typeof findActiveLink>>,
): BoltenLinkDTO | null {
  if (!row?.externalId) return null;
  return {
    projectId: row.externalId,
    projectName: row.externalName,
    validatedAt: readValidatedAt(row.config),
  };
}

/** Estado do vínculo — só banco, nenhuma chamada à Bolten. */
export async function getBoltenStatus(
  scope: BoltenClientScope,
  source: BoltenProjectSource = getBoltenClient(),
): Promise<BoltenStatusDTO> {
  await assertClientInScope(scope);
  return {
    configured: source.isConfigured(),
    link: toLinkDTO(await findActiveLink(scope)),
  };
}

export interface BoltenLinkedClient {
  clientId: string;
  clientName: string;
}

/**
 * Clientes do tenant/espaço com projeto Bolten vinculado (vínculo vivo, cliente
 * não excluído) — a ponta operacional das métricas de custo. Só banco: a API
 * da Bolten não informa usuários nem ferramentas em uso.
 */
export function listLinkedBoltenClients(scope: {
  tenantId: string;
  space: string;
}): Promise<BoltenLinkedClient[]> {
  return listLinkedClients(scope, "BOLTEN");
}

/**
 * Clientes do tenant/espaço com conta CONECTADA no provider `platform`
 * (vínculo vivo, cliente não excluído) — mesma regra do Bolten, por
 * plataforma (5B.2.4).
 */
export async function listLinkedClients(
  scope: { tenantId: string; space: string },
  platform: IntegrationPlatform,
): Promise<BoltenLinkedClient[]> {
  const rows = await prisma.clientIntegration.findMany({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      platform,
      status: "CONNECTED",
      deletedAt: null,
      externalId: { not: null },
      client: { deletedAt: null },
    },
    select: { clientId: true, client: { select: { companyName: true } } },
  });
  return rows.map((row) => ({
    clientId: row.clientId,
    clientName: row.client.companyName,
  }));
}

/**
 * Projetos que a chave alcança, marcando os já vinculados. Projeto de outro
 * cliente aparece como indisponível, sem dizer qual cliente (pode ser de
 * outro espaço ou tenant).
 */
export async function listBoltenProjectsForClient(
  scope: BoltenClientScope,
  source: BoltenProjectSource = getBoltenClient(),
): Promise<BoltenProjectListDTO> {
  await assertClientInScope(scope);
  const page = await fetchProjects(source);
  const ids = page.items.map((p) => p.id);
  const taken = ids.length
    ? await prisma.clientIntegration.findMany({
        where: { platform: "BOLTEN", externalId: { in: ids }, deletedAt: null },
        select: { externalId: true, clientId: true },
      })
    : [];
  const owner = new Map(taken.map((t) => [t.externalId, t.clientId]));
  return {
    projects: page.items.map((p) => {
      const clientId = owner.get(p.id);
      return {
        id: p.id,
        name: p.name,
        linkedTo: !clientId
          ? null
          : clientId === scope.clientId
            ? "THIS"
            : "OTHER",
      };
    }),
    truncated: page.truncated,
    total: page.pagination.total,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/**
 * Vincula (ou troca) o projeto do cliente. O project_id só é gravado depois
 * de aparecer na lista real da Bolten; a troca libera o projeto anterior.
 */
export async function linkBoltenProject(
  scope: BoltenClientScope,
  rawProjectId: string,
  actorId: string | null,
  source: BoltenProjectSource = getBoltenClient(),
  now: Date = new Date(),
): Promise<BoltenStatusDTO> {
  await assertClientInScope(scope);
  const projectId = rawProjectId.trim();
  // Formato antes de qualquer rede: id malformado nem vai à Bolten.
  if (!isBoltenId(projectId)) {
    throw new BadRequestError("Projeto Bolten inválido.");
  }

  const page = await fetchProjects(source);
  const project = page.items.find((p) => p.id === projectId);
  if (!project) {
    throw new BadRequestError(
      page.truncated
        ? "Não foi possível confirmar o projeto: a Bolten devolveu só parte da lista."
        : "O projeto informado não pertence à conta Bolten.",
    );
  }

  const taken = await prisma.clientIntegration.findFirst({
    where: {
      platform: "BOLTEN",
      externalId: project.id,
      deletedAt: null,
      NOT: { clientId: scope.clientId },
    },
    select: { id: true },
  });
  if (taken) throw new ConflictError(PROJECT_TAKEN_MESSAGE);

  // A linha pode existir apagada (o unique clientId+platform ainda a ocupa):
  // revive em vez de criar, como `upsertIntegration`.
  const existing = await prisma.clientIntegration.findFirst({
    where: { clientId: scope.clientId, platform: "BOLTEN" },
    select: { id: true, externalId: true, deletedAt: true },
  });
  const data = {
    tenantId: scope.tenantId,
    space: scope.space,
    externalId: project.id,
    externalName: project.name,
    status: "CONNECTED" as const,
    config: { validatedAt: now.toISOString() },
    lastError: null,
  };
  // Vínculo ABERTO antes desta chamada (não excluído): base do histórico.
  const openBefore =
    existing && !existing.deletedAt && existing.externalId
      ? existing.externalId
      : null;
  try {
    // Linha e histórico juntos: o evento nunca existe sem a mudança, nem o
    // contrário. `ClientIntegration` é reaproveitada e não guarda os períodos
    // (apuração do custo Bolten, 4D.2); o histórico append-only guarda.
    await prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.clientIntegration.update({
          where: { id: existing.id },
          data: { ...data, deletedAt: null },
        });
      } else {
        await tx.clientIntegration.create({
          data: {
            ...data,
            clientId: scope.clientId,
            platform: "BOLTEN",
            createdById: actorId,
          },
        });
      }
      if (openBefore !== project.id) {
        const base = {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: scope.clientId,
          platform: "BOLTEN" as const,
          occurredAt: now,
          actorId,
        };
        // Troca de projeto: encerra o anterior no mesmo instante.
        if (openBefore) {
          await tx.clientIntegrationLinkEvent.create({
            data: { ...base, kind: "UNLINKED", externalId: openBefore },
          });
        }
        await tx.clientIntegrationLinkEvent.create({
          data: { ...base, kind: "LINKED", externalId: project.id },
        });
      }
    });
  } catch (error) {
    // Corrida perdida para outro vínculo do mesmo projeto ou cliente.
    if (isUniqueViolation(error))
      throw new ConflictError(PROJECT_TAKEN_MESSAGE);
    throw error;
  }

  const previous = existing && !existing.deletedAt ? existing.externalId : null;
  await logInfo({
    scope: "bolten",
    action: "client-link",
    message: "Cliente vinculado a projeto Bolten.",
    tenantId: scope.tenantId,
    space: scope.space,
    userId: actorId ?? undefined,
    metadata: {
      clientId: scope.clientId,
      projectId: maskBoltenId(project.id),
      replaced:
        previous && previous !== project.id ? maskBoltenId(previous) : null,
    },
  });

  return getBoltenStatus(scope, source);
}

/**
 * Remove o vínculo LOCAL (soft delete). Não chama a Bolten: o projeto, os
 * contatos e as oportunidades de lá continuam como estão.
 */
export async function unlinkBoltenProject(
  scope: BoltenClientScope,
  actorId: string | null,
): Promise<void> {
  await assertClientInScope(scope);
  const active = await prisma.clientIntegration.findFirst({
    where: {
      tenantId: scope.tenantId,
      space: scope.space,
      clientId: scope.clientId,
      platform: "BOLTEN",
      deletedAt: null,
    },
    select: { id: true, externalId: true },
  });
  if (!active) throw new NotFoundError("Cliente sem vínculo Bolten.");

  const unlinkedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.clientIntegration.update({
      where: { id: active.id },
      data: { deletedAt: unlinkedAt },
    });
    if (active.externalId) {
      await tx.clientIntegrationLinkEvent.create({
        data: {
          tenantId: scope.tenantId,
          space: scope.space,
          clientId: scope.clientId,
          platform: "BOLTEN",
          kind: "UNLINKED",
          externalId: active.externalId,
          occurredAt: unlinkedAt,
          actorId,
        },
      });
    }
  });
  await logInfo({
    scope: "bolten",
    action: "client-unlink",
    message: "Vínculo com projeto Bolten removido (só na LeadForge).",
    tenantId: scope.tenantId,
    space: scope.space,
    userId: actorId ?? undefined,
    metadata: {
      clientId: scope.clientId,
      projectId: active.externalId ? maskBoltenId(active.externalId) : null,
    },
  });
}
