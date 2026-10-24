/**
 * Resolução central de dispatch por Space — Etapas 2–6.
 *
 * Ordem de resolução do CC:
 * 1. eventKey inválido → cc [], sem senderProfile
 * 2. NO_CC → cc [], mas senderProfile do registry (From ainda vale)
 * 3. Destinatários normalizados…
 * 4. Fallback legado SpaceEmailEventConfig.ccEmails
 * 5. Dedupe + remover interseção com TO
 *
 * senderProfile vem sempre do registry do eventKey (nunca do Client).
 */

import { prisma } from "@backend/lib/prisma";
import { EMAIL_EVENTS, isCcDispatchSupported, isEmailEventKey } from "./events";
import { normalizeCcEmail, subtractToFromCc } from "./cc";
import type { EmailSenderProfile } from "./sender-profile";

/** Re-normaliza CC persistido; endereço inválido/injetável é descartado. */
function sanitizeStoredCcEmails(raw: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    try {
      const email = normalizeCcEmail(item);
      if (!email || seen.has(email)) continue;
      seen.add(email);
      out.push(email);
    } catch {
      // Dado legado / edição direta no DB — não derruba o envio.
    }
  }
  return out;
}

export interface ResolveEmailDispatchInput {
  eventKey: string;
  tenantId: string;
  space: string;
  /** Destinatário(s) principal(is) já resolvidos pela regra de negócio. */
  to: string | readonly string[];
  /**
   * Client do evento (quando houver). Em MULTI_CLIENT inclui recipients
   * daquele Client além dos Space-wide. Em DEDICATED costuma ser null.
   */
  clientId?: string | null;
}

export interface EmailDispatchResolution {
  /** CCs efetivos (já sem duplicata com TO). Vazio = não passar `cc` ao sender. */
  cc: string[];
  /** De onde veio o CC — útil em testes / diagnóstico sem logar e-mails. */
  source: "recipients" | "legacy" | "none";
  /** Profile do registry — caller passa a `sendEmail({ senderProfile })`. */
  senderProfile: EmailSenderProfile | null;
}

export async function resolveEmailDispatch(
  input: ResolveEmailDispatchInput,
): Promise<EmailDispatchResolution> {
  if (!isEmailEventKey(input.eventKey)) {
    return { cc: [], source: "none", senderProfile: null };
  }

  const senderProfile = EMAIL_EVENTS[input.eventKey].defaultSenderProfile;

  if (!isCcDispatchSupported(input.eventKey)) {
    return { cc: [], source: "none", senderProfile };
  }

  const clientId = input.clientId?.trim() || null;

  const recipientRows = await prisma.emailCopyRecipient.findMany({
    where: {
      tenantId: input.tenantId,
      space: input.space,
      active: true,
      OR: clientId ? [{ clientId: null }, { clientId }] : [{ clientId: null }],
      events: { some: { eventKey: input.eventKey } },
    },
    select: { email: true },
  });

  if (recipientRows.length > 0) {
    const emails = sanitizeStoredCcEmails(recipientRows.map((r) => r.email));
    return {
      cc: subtractToFromCc(emails, input.to),
      source: "recipients",
      senderProfile,
    };
  }

  const legacy = await prisma.spaceEmailEventConfig.findUnique({
    where: {
      tenantId_space_eventKey: {
        tenantId: input.tenantId,
        space: input.space,
        eventKey: input.eventKey,
      },
    },
    select: { ccEmails: true },
  });
  if (!legacy?.ccEmails.length) {
    return { cc: [], source: "none", senderProfile };
  }
  const legacyCc = sanitizeStoredCcEmails(legacy.ccEmails);
  if (!legacyCc.length) {
    return { cc: [], source: "none", senderProfile };
  }
  return {
    cc: subtractToFromCc(legacyCc, input.to),
    source: "legacy",
    senderProfile,
  };
}
