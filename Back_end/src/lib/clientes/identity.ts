/**
 * Serviço único de identidade de Client — encontra ou cria, com
 * deduplicação determinística e segura contra concorrência. Ponto central
 * pra reduzir os ~9 lugares que hoje fazem `prisma.client.create` cada um
 * com sua própria (ou nenhuma) checagem de duplicidade.
 *
 * Hierarquia de correspondência (nessa prioridade):
 *   1. CPF/CNPJ válido e normalizado;
 *   2. e-mail normalizado (trim + lowercase);
 *   3. WhatsApp normalizado (mesma máscara já usada pro cadastro).
 *
 * NUNCA faz merge automático: se sinais diferentes do mesmo payload apontam
 * pra Clients diferentes, ou se o documento informado diverge do já
 * cadastrado no Client encontrado por e-mail/telefone, a chamada rejeita
 * com `ConflictError` — resolução é sempre manual. Quando encontra um
 * Client compatível, só PREENCHE campo vazio, nunca sobrescreve dado já
 * existente (mesmo comportamento que `findOrCreatePublicClient` já tinha).
 *
 * `tenantId` NUNCA é resolvido aqui dentro (nem hardcoded, nem lido de
 * sessão) — é responsabilidade do CALLER server-side, que já resolveu o
 * contexto certo (sessão autenticada via `getCurrentTenantId()`, ou
 * constante da própria rota pública) antes de chamar esta função. Isso é
 * seguro porque nada aqui é exposto direto a uma rota HTTP: um browser
 * nunca alcança este módulo sem passar por um caller que já decidiu o
 * tenant/space corretos primeiro. Todo lock e toda query levam tenantId +
 * space juntos.
 *
 * Escopo desta versão (Etapa 3 — PR 1): só identidade + find/create +
 * dedup. NÃO decide `ClientStatus`/conversão comercial (LEAD→ACTIVE) — isso
 * continua inteiramente fora daqui, sem chamada a `markDealWon` nem
 * qualquer mudança de status. Ver auditoria do PR pra quais dos ~9 pontos
 * de criação foram migrados pra cá e quais ficaram de fora (e por quê).
 */

import { prisma } from "@backend/lib/prisma";
import type { Client, Prisma } from "@prisma/client";
import { BadRequestError, ConflictError } from "@backend/lib/api";
import { logWarn } from "@backend/lib/observability/logger";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import { sha256Hex } from "@backend/lib/shared/crypto";
import { toClientDTO, type ClientDTO } from "./types";

export interface ClientIdentityInput {
  /**
   * Resolvido pelo CALLER server-side — nunca de body público. Preferência:
   * `getCurrentTenantId()` em contexto autenticado; constante da própria
   * rota pública quando não há sessão (o sistema hoje é majoritariamente
   * "leadforge", mas este serviço não assume isso por conta própria — o
   * caller decide e passa explícito).
   */
  tenantId: string;
  /** Mesmo princípio de `tenantId`: sempre já resolvido pelo caller (via
   *  `getActiveSpaceId()`, ou constante do próprio fluxo público). */
  space: string;
  nome: string;
  personType?: "PF" | "PJ";
  /** Com ou sem máscara — normalizado antes de comparar/gravar. Ausente é
   *  válido (nem toda origem coleta documento); se informado, precisa
   *  passar no dígito verificador — documento inválido é rejeitado, nunca
   *  vira identidade canônica. */
  cpfCnpj?: string;
  email?: string;
  /** Confirmado como WhatsApp de verdade pelo caller (ex.: link wa.me
   *  encontrado) — nunca um telefone genérico. Único campo usado na
   *  hierarquia de dedup (ver docstring do módulo); `phone` abaixo NUNCA
   *  entra como sinal de identidade, só é preenchido quando ausente. */
  whatsapp?: string;
  /** Telefone comum, sem confirmação de ser WhatsApp — não participa da
   *  dedup, só completa `Client.phone` quando vazio. */
  phone?: string;
  website?: string;
  instagram?: string;
  facebook?: string;
  linkedin?: string;
  zipCode?: string;
  streetName?: string;
  streetNumber?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  segment?: string;
  notes?: string;
  /** Só para log de conflito (§10) — identifica de onde veio a chamada
   *  (ex.: "public-leads", "email-contact", "bio-instagram"). */
  origin?: string;
  /** Correlation/request id, quando o caller já tiver um. */
  requestId?: string;
}

export interface ClientIdentityResult {
  client: ClientDTO;
  created: boolean;
}

interface NormalizedDoc {
  digits: string;
  masked: string;
}

/** `null` = ausente (válido, sem sinal). Lança se PRESENTE e inválido —
 *  "ausente != inválido" (§5): nunca silenciosamente ignora um documento
 *  com dígito verificador errado. */
function normalizeDocument(
  raw: string | undefined,
  personType?: "PF" | "PJ",
): NormalizedDoc | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (!isValidCpfCnpj(digits, personType)) {
    throw new BadRequestError(
      personType === "PJ"
        ? "CNPJ inválido."
        : personType === "PF"
          ? "CPF inválido."
          : "CPF/CNPJ inválido.",
    );
  }
  return { digits, masked: maskCpfCnpj(digits, personType) };
}

function normalizeEmail(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  return trimmed ? trimmed.toLowerCase() : null;
}

function normalizePhone(raw: string | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits ? maskPhone(digits) : null;
}

/**
 * Mesma chave sempre, nessa mesma ordem (doc → email → phone) — qualquer
 * chamada concorrente que compartilhe QUALQUER um dos três sinais serializa
 * contra as demais que também o tenham, e a ordem fixa evita deadlock entre
 * locks múltiplos na mesma transação.
 *
 * O valor normalizado (dígitos do documento, e-mail em minúsculo, telefone
 * mascarado) NUNCA entra em claro na chave — vira `sha256Hex` primeiro
 * (`lib/shared/crypto.ts` — genérico, sem domínio; também reaproveitado por
 * `lib/tracking/metaCapiHash.ts` pro hash de PII da Meta CAPI, mas Clientes
 * nunca depende de Tracking pra isso). A chave inteira ainda passa por
 * `hashtext()` dentro do Postgres antes de virar o bigint do lock, então o
 * hash não precisa ser truncado — nenhum ganho real de truncar uma string
 * que já não é armazenada em lugar nenhum, só passada uma vez pro
 * `pg_advisory_xact_lock`.
 */
async function acquireIdentityLocks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  doc: NormalizedDoc | null,
  email: string | null,
  phone: string | null,
): Promise<void> {
  const keys: string[] = [];
  if (doc) {
    keys.push(
      `client-identity:${tenantId}:${space}:doc:${sha256Hex(doc.digits)}`,
    );
  }
  if (email) {
    keys.push(`client-identity:${tenantId}:${space}:email:${sha256Hex(email)}`);
  }
  if (phone) {
    keys.push(`client-identity:${tenantId}:${space}:phone:${sha256Hex(phone)}`);
  }
  for (const key of keys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
  }
}

/**
 * Encontra ou cria a identidade canônica de um Client, escopada por
 * tenant+space, com deduplicação por CPF/CNPJ → e-mail → WhatsApp. Ver o
 * comentário do módulo para a hierarquia completa, a regra de conflito e a
 * regra de tenant/space (sempre resolvidos pelo caller, nunca aqui dentro).
 */
export async function findOrCreateClientIdentity(
  input: ClientIdentityInput,
): Promise<ClientIdentityResult> {
  const { tenantId, space } = input;
  const doc = normalizeDocument(input.cpfCnpj, input.personType);
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.whatsapp);

  return prisma.$transaction(async (tx) => {
    await acquireIdentityLocks(tx, tenantId, space, doc, email, phone);

    const candidates = new Map<string, Client>();
    if (doc) {
      const c = await tx.client.findFirst({
        where: { tenantId, space, deletedAt: null, cpfCnpj: doc.masked },
      });
      if (c) candidates.set(c.id, c);
    }
    if (email) {
      const c = await tx.client.findFirst({
        where: {
          tenantId,
          space,
          deletedAt: null,
          email: { equals: email, mode: "insensitive" },
        },
      });
      if (c) candidates.set(c.id, c);
    }
    if (phone) {
      const c = await tx.client.findFirst({
        where: { tenantId, space, deletedAt: null, whatsapp: phone },
      });
      if (c) candidates.set(c.id, c);
    }

    const found = [...candidates.values()];

    if (found.length > 1) {
      await logWarn({
        scope: "clientes",
        action: "identity-conflict",
        message:
          "Sinais de identidade diferentes (e-mail/telefone) apontam pra Clients distintos — merge automático recusado.",
        tenantId,
        space,
        requestId: input.requestId,
        metadata: {
          origin: input.origin ?? null,
          existingClientIds: found.map((c) => c.id),
          conflictField: "cross-signal",
        },
      });
      throw new ConflictError(
        "Encontramos mais de um cliente com sinais de identidade diferentes (e-mail e telefone apontam para cadastros distintos). Resolva manualmente antes de continuar.",
      );
    }

    if (found.length === 1) {
      const existing = found[0];
      if (doc && existing.cpfCnpj && existing.cpfCnpj !== doc.masked) {
        await logWarn({
          scope: "clientes",
          action: "identity-conflict",
          message:
            "CPF/CNPJ informado diverge do já cadastrado para este e-mail/telefone — merge automático recusado.",
          tenantId,
          space,
          requestId: input.requestId,
          metadata: {
            origin: input.origin ?? null,
            existingClientId: existing.id,
            conflictField: "cpfCnpj",
          },
        });
        throw new ConflictError(
          "O CPF/CNPJ informado é diferente do já cadastrado para este e-mail/telefone. Resolva manualmente antes de continuar.",
        );
      }

      // Só completa campo vazio — nunca sobrescreve dado já preenchido
      // (mesmo contrato que `findOrCreatePublicClient` já tinha).
      const updated = await tx.client.update({
        where: { id: existing.id },
        data: {
          contactName: existing.contactName ?? input.nome,
          email: existing.email ?? email ?? undefined,
          whatsapp: existing.whatsapp ?? phone ?? undefined,
          phone: existing.phone ?? input.phone ?? undefined,
          cpfCnpj: existing.cpfCnpj ?? doc?.masked ?? undefined,
          personType: existing.personType ?? input.personType ?? undefined,
          segment: existing.segment ?? input.segment ?? undefined,
          website: existing.website ?? input.website ?? undefined,
          instagram: existing.instagram ?? input.instagram ?? undefined,
          facebook: existing.facebook ?? input.facebook ?? undefined,
          linkedin: existing.linkedin ?? input.linkedin ?? undefined,
          zipCode: existing.zipCode ?? input.zipCode ?? undefined,
          streetName: existing.streetName ?? input.streetName ?? undefined,
          streetNumber:
            existing.streetNumber ?? input.streetNumber ?? undefined,
          complement: existing.complement ?? input.complement ?? undefined,
          neighborhood:
            existing.neighborhood ?? input.neighborhood ?? undefined,
          city: existing.city ?? input.city ?? undefined,
          state: existing.state ?? input.state ?? undefined,
        },
      });
      return { client: toClientDTO(updated), created: false };
    }

    const created = await tx.client.create({
      data: {
        tenantId,
        space,
        companyName: input.nome,
        contactName: input.nome,
        whatsapp: phone,
        phone: input.phone ?? null,
        email,
        cpfCnpj: doc?.masked ?? null,
        personType: input.personType ?? null,
        segment: input.segment ?? null,
        status: "LEAD",
        notes: input.notes ?? null,
        website: input.website ?? null,
        instagram: input.instagram ?? null,
        facebook: input.facebook ?? null,
        linkedin: input.linkedin ?? null,
        zipCode: input.zipCode ?? null,
        streetName: input.streetName ?? null,
        streetNumber: input.streetNumber ?? null,
        complement: input.complement ?? null,
        neighborhood: input.neighborhood ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
      },
    });
    return { client: toClientDTO(created), created: true };
  });
}
