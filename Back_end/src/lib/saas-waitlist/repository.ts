/**
 * Lista de espera dos SaaS (Feature-055). Só o necessário: nome, e-mail, um
 * interesse e, quando a landing pede, o Instagram. O aceite grava o texto e a
 * versão. A resposta
 * ao inscrever é a MESMA para e-mail novo e repetido: a rota pública nunca
 * revela quem já está na lista, nem quantos são.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { cleanText } from "@backend/lib/saas-help/validation";
import { canonicalEmail } from "@backend/lib/saas-referral/antifraud";

type Db = PrismaClient | Prisma.TransactionClient;

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const subscribeSchema = z
  .object({
    name: z.string().transform(cleanText).pipe(z.string().min(2).max(100)),
    email: z.string().trim().toLowerCase().max(200).pipe(z.string().email()),
    interest: z.string().max(60).optional(),
    instagram: z
      .string()
      .trim()
      .max(40)
      .optional()
      .refine(
        (value) =>
          value === undefined ||
          value === "" ||
          /^@?[A-Za-z0-9._]{2,30}$/.test(value),
      ),
    consent: z.literal(true),
    consentVersion: z.number().int().min(1),
    turnstileToken: z.string().max(4096).optional(),
    /** Honeypot: humano não vê, bot preenche. */
    website: z.string().max(200).optional(),
    fax: z.string().max(200).optional(),
  })
  .strict();
export type SubscribeInput = z.infer<typeof subscribeSchema>;

/** `@usuario` ou `null`. `"invalid"` quando o texto não é um perfil. */
export function normalizeInstagram(
  value: string | undefined,
): string | null | "invalid" {
  if (value === undefined || value.trim() === "") return null;
  const handle = value.trim().replace(/^@+/, "");
  if (!/^[A-Za-z0-9._]{2,30}$/.test(handle)) return "invalid";
  return `@${handle}`;
}

export interface PublicWaitlistDTO {
  title: string;
  description: string;
  ctaLabel: string;
  purpose: string;
  consentText: string;
  consentVersion: number;
  interests: string[];
  /** Aberta a inscrições agora? Nunca expõe vagas nem inscritos. */
  open: boolean;
  noindex: boolean;
}

/** DTO público: só o que a página precisa. `null` = lista inexistente ou em rascunho. */
export async function getPublicWaitlist(
  db: Db,
  slug: string,
): Promise<PublicWaitlistDTO | null> {
  if (!SLUG_PATTERN.test(slug) || slug.length > 80) return null;
  const list = await db.saasWaitlist.findFirst({
    where: { slug, deletedAt: null, status: { in: ["OPEN", "CLOSED"] } },
  });
  if (!list) return null;
  return {
    title: list.title,
    description: list.description,
    ctaLabel: list.ctaLabel,
    purpose: list.purpose,
    consentText: list.consentText,
    consentVersion: list.consentVersion,
    interests: list.interests,
    open: list.status === "OPEN",
    noindex: list.noindex,
  };
}

export type SubscribeOutcome =
  | { kind: "ok" }
  /** Lista inexistente, rascunho, fechada ou cheia: mensagem neutra única. */
  | { kind: "unavailable" }
  /** O texto do aceite mudou desde que a página foi aberta. */
  | { kind: "consent_outdated" }
  | { kind: "invalid_interest" }
  | { kind: "invalid_instagram" };

export async function subscribeToWaitlist(
  db: Db,
  slug: string,
  input: SubscribeInput,
  now: Date = new Date(),
): Promise<SubscribeOutcome> {
  if (!SLUG_PATTERN.test(slug) || slug.length > 80) {
    return { kind: "unavailable" };
  }
  const list = await db.saasWaitlist.findFirst({
    where: { slug, deletedAt: null, status: "OPEN" },
  });
  if (!list) return { kind: "unavailable" };
  if (input.consentVersion !== list.consentVersion) {
    return { kind: "consent_outdated" };
  }
  if (input.interest && !list.interests.includes(input.interest)) {
    return { kind: "invalid_interest" };
  }
  const instagram = normalizeInstagram(input.instagram);
  if (instagram === "invalid") return { kind: "invalid_instagram" };
  if (list.capacity !== null) {
    const taken = await db.saasWaitlistEntry.count({
      where: {
        waitlistId: list.id,
        deletedAt: null,
        status: { not: "UNSUBSCRIBED" },
      },
    });
    if (taken >= list.capacity) return { kind: "unavailable" };
  }

  const emailCanonical = canonicalEmail(input.email);
  const existing = await db.saasWaitlistEntry.findUnique({
    where: {
      waitlistId_emailCanonical: { waitlistId: list.id, emailCanonical },
    },
    select: { id: true, status: true, deletedAt: true },
  });
  if (existing) {
    // Quem saiu e volta com novo aceite é reativado; os demais ficam como estão.
    if (existing.status === "UNSUBSCRIBED") {
      await db.saasWaitlistEntry.update({
        where: { id: existing.id },
        data: {
          status: "SUBSCRIBED",
          name: input.name,
          email: input.email,
          interest: input.interest ?? null,
          instagram,
          consentAt: now,
          consentVersion: list.consentVersion,
          unsubscribedAt: null,
          anonymizedAt: null,
          deletedAt: null,
        },
      });
    }
    return { kind: "ok" };
  }
  try {
    await db.saasWaitlistEntry.create({
      data: {
        waitlistId: list.id,
        name: input.name,
        email: input.email,
        emailCanonical,
        interest: input.interest ?? null,
        instagram,
        consentAt: now,
        consentVersion: list.consentVersion,
      },
    });
  } catch (e) {
    // Duas inscrições simultâneas do mesmo e-mail: a segunda é só repetição.
    if (
      !(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
    ) {
      throw e;
    }
  }
  return { kind: "ok" };
}

export const unsubscribeSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(200).pipe(z.string().email()),
    turnstileToken: z.string().max(4096).optional(),
    website: z.string().max(200).optional(),
    fax: z.string().max(200).optional(),
  })
  .strict();
export type UnsubscribeInput = z.infer<typeof unsubscribeSchema>;

/**
 * Descadastro (Feature-055.2). A rota responde sempre igual, exista ou não a
 * inscrição. Sai quem está inscrito ou convidado; quem já virou cliente
 * (`CONVERTED`) fica como está. O nome e o interesse são apagados e o e-mail
 * guardado é só o canônico, para a lista nunca mais convidar essa pessoa sem
 * um novo aceite.
 */
export async function unsubscribeFromWaitlist(
  db: Db,
  slug: string,
  email: string,
  now: Date = new Date(),
): Promise<{ removed: boolean }> {
  if (!SLUG_PATTERN.test(slug) || slug.length > 80) return { removed: false };
  const list = await db.saasWaitlist.findFirst({
    where: { slug, deletedAt: null },
    select: { id: true },
  });
  if (!list) return { removed: false };
  const emailCanonical = canonicalEmail(email);
  const result = await db.saasWaitlistEntry.updateMany({
    where: {
      waitlistId: list.id,
      emailCanonical,
      status: { in: ["SUBSCRIBED", "INVITED"] },
    },
    data: {
      status: "UNSUBSCRIBED",
      unsubscribedAt: now,
      name: "Removido",
      email: emailCanonical,
      interest: null,
      instagram: null,
    },
  });
  return { removed: result.count > 0 };
}
