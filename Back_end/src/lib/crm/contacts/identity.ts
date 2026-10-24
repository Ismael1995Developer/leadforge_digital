/**
 * Vinculação automática negócio↔contato a partir de WhatsApp — CRM.
 *
 * Encontra ou cria o `CrmContact` certo pra um `Deal` que chega com telefone
 * mas sem `contactId` escolhido manualmente (ex.: negócio criado a partir de
 * um número de WhatsApp). Mesmo espírito de `Back_end/src/lib/clientes/identity.ts`
 * (dedup determinística, nunca merge automático em conflito, lock de
 * concorrência via `pg_advisory_xact_lock`) — este módulo é o par para
 * `CrmContact`, que `identity.ts` explicitamente NÃO cobre (ver o cabeçalho
 * de `Back_end/src/lib/prospect/scrape/import.ts`: `CrmContact` é pessoa vinculada a
 * uma empresa já existente, `Client` é a empresa).
 *
 * **Normalização — só dígitos, não mascarada.** `CrmContact.whatsapp` é
 * gravado como dígitos puros (`onlyDigits`, `crm/contacts/repository.ts`,
 * usado também por `findCrmContactDuplicates`) — DIFERENTE de
 * `Client.whatsapp`, que é mascarado (`maskPhone`, `clientes/identity.ts`).
 * Usar a normalização errada faria esta busca nunca bater com contatos já
 * cadastrados pela tela manual. `maskPhone` só entra aqui pra formatar o
 * nome de fallback de um contato novo (legibilidade), nunca pra comparar.
 *
 * **Hierarquia de correspondência — só telefone.** Diferente de
 * `findOrCreateClientIdentity` (documento → e-mail → telefone), esta função
 * só recebe telefone: é o único sinal que "negócio criado com WhatsApp"
 * garante existir. `clientId`, quando informado pelo caller, entra só como
 * SEGUNDO sinal — não pra buscar, mas pra decidir se o contato encontrado
 * por telefone é seguro de reutilizar (ver a regra de conflito abaixo).
 *
 * **Regra de conflito — nunca associa empresas diferentes por telefone
 * compartilhado.** Encontrado exatamente 1 contato pelo telefone:
 *   - `clientId` do caller ausente, OU do contato encontrado ausente, OU os
 *     dois iguais → REUTILIZA (nenhuma contradição declarada);
 *   - os dois presentes e DIFERENTES → não reutiliza — telefone
 *     compartilhado por duas empresas (linha comercial genérica, revenda de
 *     chip, etc.) é motivo real pra não presumir a mesma pessoa.
 * Encontrado MAIS de 1 contato com o mesmo telefone (duplicata que já
 * existia antes desta função existir — não há `@@unique` em
 * `CrmContact.whatsapp`) → ambíguo por definição, mesma resposta.
 *
 * Em QUALQUER dos dois casos de conflito: nunca reutiliza, nunca escolhe um
 * dos candidatos "no palpite" — cria um contato NOVO (a "correspondência seg
 * ura" exigida pelo briefing não existe) e devolve `conflict: true`, pra
 * quem chamou registrar a pendência de revisão manual (`logCommercialEvent`
 * na timeline do negócio — nunca decidido aqui, este módulo não conhece
 * `Deal`). Nunca lança: o negócio sempre é criado (`CLAUDE.md`, "Gravação
 * crítica" — a ação principal se completa; a ambiguidade vira pendência
 * registrada, não bloqueio).
 *
 * **Nunca sobrescreve um contato encontrado.** Reutilizar é só ler e linkar
 * — nenhum campo do contato existente (nome, `clientId`, e-mail…) é tocado.
 * Mais conservador que `findOrCreateClientIdentity` (que completa campo
 * vazio) de propósito: o escopo pedido é só a vinculação negócio↔contato,
 * não um merge de dados de contato.
 *
 * **Concorrência.** `pg_advisory_xact_lock` por telefone normalizado
 * (tenant+space+hash), dentro da MESMA transação que lê e grava — duas
 * chamadas simultâneas com o mesmo telefone serializam; a segunda enxerga o
 * que a primeira acabou de commitar e reutiliza, nunca duplica. Mesma
 * técnica de `clientes/identity.ts`, chave de namespace diferente
 * (`crm-contact-identity:`) pra nunca colidir com o lock de Client.
 *
 * **Tenant/space sempre explícitos, nunca resolvidos aqui dentro** — mesmo
 * contrato de `identity.ts`: o caller (`createDeal`) já os resolveu.
 */

import { prisma } from "@backend/lib/prisma";
import type { CrmContact, Prisma } from "@prisma/client";
import { logWarn } from "@backend/lib/observability/logger";
import { maskPhone } from "@backend/lib/shared/masks";
import { sha256Hex } from "@backend/lib/shared/crypto";
import { toCrmContactDTO } from "./repository";
import type { CrmContactDTO } from "./types";

export interface ContactIdentityInput {
  tenantId: string;
  space: string;
  /** Confirmado pelo caller como WhatsApp do contato — único sinal de busca
   *  desta função. Com ou sem máscara; normalizado (só dígitos) antes de
   *  comparar ou gravar. */
  whatsapp: string;
  /** Nome do contato — só usado se for preciso CRIAR (nunca sobrescreve
   *  nome já cadastrado). Ausente/vazio cai no fallback
   *  "Contato (DD) NNNNN-NNNN". */
  name?: string;
  /** Empresa (Client) já resolvida pelo caller para o negócio, se houver —
   *  usada só (a) pra decidir se um contato encontrado é seguro de
   *  reutilizar, e (b) pra gravar no contato CRIADO. Nunca reescreve
   *  `clientId` de um contato já existente (ver cabeçalho). */
  clientId?: string;
  /** Só para o log de conflito — de onde veio a chamada (ex.:
   *  "crm-deal-create"). Nunca telefone/e-mail em claro. */
  origin?: string;
  requestId?: string;
}

export interface ContactIdentityResult {
  contact: CrmContactDTO;
  created: boolean;
  /** Havia telefone já cadastrado, mas a reutilização foi recusada por
   *  segurança (empresa diferente, ou mais de um contato já com este
   *  telefone) — um contato NOVO foi criado no lugar do encontrado. Sinal
   *  pra quem chamou registrar a pendência de revisão manual. */
  conflict: boolean;
}

/** `null` = telefone ausente ou sem nenhum dígito — nada a resolver. Quem
 *  chama decide o que fazer (hoje: `createDeal` só invoca esta função
 *  quando o campo já veio preenchido, então este caso só cobre um valor
 *  presente mas inútil, ex.: só espaços/símbolos). */
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length ? digits : null;
}

/**
 * Mesma chave sempre, pro mesmo telefone — qualquer chamada concorrente que
 * o compartilhe serializa contra as demais. O valor normalizado nunca entra
 * em claro na chave (`sha256Hex` primeiro, mesmo padrão de
 * `clientes/identity.ts`).
 */
async function acquireContactPhoneLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  space: string,
  phone: string,
): Promise<void> {
  const key = `crm-contact-identity:${tenantId}:${space}:phone:${sha256Hex(phone)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
}

type ContactWithClient = CrmContact & {
  client?: { companyName: string } | null;
};

const includeClient = {
  client: { select: { companyName: true } },
} satisfies Prisma.CrmContactInclude;

/**
 * Encontra ou cria o `CrmContact` certo pra um telefone de WhatsApp,
 * escopado por tenant+space. Ver o cabeçalho do módulo para a regra de
 * conflito completa.
 */
export async function findOrCreateContactIdentity(
  input: ContactIdentityInput,
): Promise<ContactIdentityResult | null> {
  const { tenantId, space } = input;
  const phone = normalizePhone(input.whatsapp);
  if (!phone) return null;

  return prisma.$transaction(async (tx) => {
    await acquireContactPhoneLock(tx, tenantId, space, phone);

    const found = (await tx.crmContact.findMany({
      where: { tenantId, space, deletedAt: null, whatsapp: phone },
      include: includeClient,
    })) as ContactWithClient[];

    let conflict = false;
    let reuse: ContactWithClient | null = null;

    if (found.length === 1) {
      const existing = found[0];
      const compatible =
        !input.clientId ||
        !existing.clientId ||
        existing.clientId === input.clientId;
      if (compatible) reuse = existing;
      else conflict = true;
    } else if (found.length > 1) {
      conflict = true;
    }

    if (conflict) {
      // Sem PII: nunca telefone/e-mail em claro, só ids e o tipo do
      // conflito (mesma restrição de `clientes/identity.ts`).
      await logWarn({
        scope: "crm-contatos",
        action: "identity-conflict",
        message:
          found.length > 1
            ? "Mais de um contato já existe para este telefone — merge automático recusado, contato novo criado."
            : "Telefone já pertence a um contato de outra empresa — merge automático recusado, contato novo criado.",
        tenantId,
        space,
        requestId: input.requestId,
        metadata: {
          origin: input.origin ?? null,
          existingContactIds: found.map((c) => c.id),
          conflictField: found.length > 1 ? "multiple-matches" : "clientId",
        },
      });
    }

    if (reuse) {
      return {
        contact: toCrmContactDTO(reuse),
        created: false,
        conflict: false,
      };
    }

    const created = (await tx.crmContact.create({
      data: {
        tenantId,
        space,
        name: input.name?.trim() || `Contato ${maskPhone(phone)}`,
        whatsapp: phone,
        clientId: input.clientId ?? null,
        source: input.origin ?? null,
      },
      include: includeClient,
    })) as ContactWithClient;

    return {
      contact: toCrmContactDTO(created),
      created: true,
      conflict,
    };
  });
}
