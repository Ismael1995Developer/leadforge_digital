/**
 * Gestão da lista de espera pelo Master (Feature-055.3): listas, inscritos,
 * convite em lote, exportação, conversão e retenção. Convidar só MARCA quem foi
 * chamado e quando: nenhum e-mail sai daqui (o envio, se houver, é decisão do
 * dono e acontece fora do sistema). O texto vira texto puro e o `slug` não muda
 * depois de criado, porque é o endereço público da lista.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { cleanText } from "@backend/lib/saas-help/validation";
import { canonicalEmail } from "@backend/lib/saas-referral/antifraud";
import { RETENTION_MONTHS } from "./legal-texts";
import { SLUG_PATTERN } from "./repository";

type Db = PrismaClient | Prisma.TransactionClient;

export const WAITLIST_PRODUCTS = ["erp_juridico", "leadforge_flow"] as const;
// A constante mora no módulo puro dos textos (a tela e o texto sugerido a usam).
export { RETENTION_MONTHS } from "./legal-texts";

/** Origem que pode incorporar o formulário: https, sem caminho, sem curinga. */
export function normalizeEmbedOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    if (url.hostname.includes("*")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const embedOrigin = z
  .string()
  .max(200)
  .transform((v, ctx) => {
    const origin = normalizeEmbedOrigin(v);
    if (!origin) {
      ctx.addIssue({
        code: "custom",
        message:
          "use um endereço https completo do site, sem caminho (ex.: https://meusite.com.br)",
      });
      return z.NEVER;
    }
    return origin;
  });

const text = (max: number, min = 1) =>
  z.string().transform(cleanText).pipe(z.string().min(min).max(max));

// Forma SEM padrões (ver a nota em `saas-recovery`): `.partial()` do Zod 4 manteria
// os padrões e a edição parcial apagaria interesses, selo e sites do embed.
const shape = {
  productKey: z.enum(WAITLIST_PRODUCTS),
  slug: z
    .string()
    .min(3)
    .max(60)
    .regex(SLUG_PATTERN, "use letras minúsculas, números e hífen"),
  campaign: text(100),
  title: text(120),
  description: text(600),
  ctaLabel: text(40),
  purpose: text(400),
  consentText: text(500),
  interests: z.array(text(60)).max(10),
  capacity: z.number().int().min(1).max(1_000_000).nullable().optional(),
  noindex: z.boolean(),
  /** Sites autorizados a incorporar o formulário (vazio = ninguém). */
  embedOrigins: z.array(embedOrigin).max(10),
};
const base = z.object({
  ...shape,
  ctaLabel: shape.ctaLabel.default("Quero entrar na lista"),
  interests: shape.interests.default([]),
  noindex: shape.noindex.default(true),
  embedOrigins: shape.embedOrigins.default([]),
});

export const waitlistCreateSchema = base.strict();
export const waitlistUpdateSchema = z
  .object(shape)
  .omit({ slug: true, productKey: true })
  .partial()
  .extend({ status: z.enum(["OPEN", "CLOSED"]).optional() })
  .strict();

export const inviteSchema = z
  .object({
    limit: z.number().int().min(1).max(500),
    interest: z.string().max(60).optional(),
  })
  .strict();

export const entriesQuerySchema = z
  .object({
    status: z
      .enum(["SUBSCRIBED", "INVITED", "CONVERTED", "UNSUBSCRIBED"])
      .optional(),
    interest: z.string().max(60).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  .strict();
export type EntriesQuery = z.infer<typeof entriesQuerySchema>;

const alive = { deletedAt: null } as const;

export async function listWaitlists(db: Db) {
  const lists = await db.saasWaitlist.findMany({
    where: alive,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const counts = await db.saasWaitlistEntry.groupBy({
    by: ["waitlistId", "status"],
    where: { deletedAt: null, waitlistId: { in: lists.map((l) => l.id) } },
    _count: { _all: true },
  });
  return lists.map((l) => {
    const by = (status: string) =>
      counts.find((c) => c.waitlistId === l.id && c.status === status)?._count
        ._all ?? 0;
    return {
      id: l.id,
      productKey: l.productKey,
      slug: l.slug,
      campaign: l.campaign,
      title: l.title,
      description: l.description,
      ctaLabel: l.ctaLabel,
      purpose: l.purpose,
      consentText: l.consentText,
      consentVersion: l.consentVersion,
      interests: l.interests,
      capacity: l.capacity,
      status: l.status,
      noindex: l.noindex,
      embedOrigins: l.embedOrigins,
      counts: {
        subscribed: by("SUBSCRIBED"),
        invited: by("INVITED"),
        converted: by("CONVERTED"),
        unsubscribed: by("UNSUBSCRIBED"),
      },
    };
  });
}

export async function createWaitlist(
  db: Db,
  input: z.infer<typeof waitlistCreateSchema>,
  userId: string,
) {
  try {
    return await db.saasWaitlist.create({
      data: {
        ...input,
        capacity: input.capacity ?? null,
        status: "DRAFT",
        createdById: userId,
      },
      select: { id: true },
    });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      throw new BadRequestError("este endereço (slug) já está em uso");
    }
    throw e;
  }
}

async function mustFind(db: Db, id: string) {
  const l = await db.saasWaitlist.findFirst({ where: { id, ...alive } });
  if (!l) throw new NotFoundError("lista inexistente");
  return l;
}

/**
 * Mudar a finalidade ou o texto do aceite sobe a VERSÃO: quem estava com a
 * página aberta precisa confirmar de novo (a inscrição recusa a versão velha).
 */
export async function updateWaitlist(
  db: Db,
  id: string,
  patch: z.infer<typeof waitlistUpdateSchema>,
  now: Date = new Date(),
) {
  const cur = await mustFind(db, id);
  const textChanged =
    (patch.consentText !== undefined &&
      patch.consentText !== cur.consentText) ||
    (patch.purpose !== undefined && patch.purpose !== cur.purpose);
  const { status, ...rest } = patch;
  await db.saasWaitlist.update({
    where: { id },
    data: {
      ...rest,
      ...(textChanged ? { consentVersion: cur.consentVersion + 1 } : {}),
      ...(status ? { status, closedAt: status === "CLOSED" ? now : null } : {}),
    },
  });
}

export async function deleteWaitlist(db: Db, id: string, now = new Date()) {
  const cur = await mustFind(db, id);
  if (cur.status === "OPEN") {
    throw new BadRequestError("feche a lista antes de excluir");
  }
  await db.saasWaitlist.update({ where: { id }, data: { deletedAt: now } });
}

function entryWhere(listId: string, q: Partial<EntriesQuery>) {
  return {
    waitlistId: listId,
    deletedAt: null,
    ...(q.status ? { status: q.status } : {}),
    ...(q.interest ? { interest: q.interest } : {}),
  } satisfies Prisma.SaasWaitlistEntryWhereInput;
}

const PAGE = 25;

export async function listEntries(db: Db, listId: string, q: EntriesQuery) {
  await mustFind(db, listId);
  const where = entryWhere(listId, q);
  const [rows, total] = await Promise.all([
    db.saasWaitlistEntry.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (q.page - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        name: true,
        email: true,
        interest: true,
        instagram: true,
        status: true,
        createdAt: true,
        invitedAt: true,
      },
    }),
    db.saasWaitlistEntry.count({ where }),
  ]);
  return {
    total,
    pageSize: PAGE,
    items: rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      invitedAt: r.invitedAt?.toISOString() ?? null,
    })),
  };
}

const STATUS_LABEL: Record<string, string> = {
  SUBSCRIBED: "Inscrito",
  INVITED: "Convidado",
  CONVERTED: "Virou cliente",
  UNSUBSCRIBED: "Removido",
};

/** Tabela da exportação (quem saiu aparece sem nome, só como removido). */
export async function exportEntriesTable(
  db: Db,
  listId: string,
  q: Partial<EntriesQuery>,
): Promise<Array<Array<string>>> {
  await mustFind(db, listId);
  const rows = await db.saasWaitlistEntry.findMany({
    where: entryWhere(listId, q),
    orderBy: { createdAt: "asc" },
    take: 20_000,
  });
  return [
    [
      "Nome",
      "E-mail",
      "Instagram",
      "Interesse",
      "Situação",
      "Inscrito em",
      "Convidado em",
    ],
    ...rows.map((r) => [
      r.name,
      r.email,
      r.instagram ?? "",
      r.interest ?? "",
      STATUS_LABEL[r.status] ?? r.status,
      r.createdAt.toISOString().slice(0, 10),
      r.invitedAt?.toISOString().slice(0, 10) ?? "",
    ]),
  ];
}

/**
 * Convida os inscritos mais antigos (opcionalmente de um interesse). Só marca
 * `INVITED` e registra o lote; nada é enviado. Quem já foi convidado, saiu ou
 * virou cliente não entra de novo.
 */
export async function inviteBatch(
  db: PrismaClient,
  listId: string,
  input: z.infer<typeof inviteSchema>,
  userId: string,
  now: Date = new Date(),
) {
  await mustFind(db, listId);
  return db.$transaction(async (tx) => {
    const picked = await tx.saasWaitlistEntry.findMany({
      where: {
        waitlistId: listId,
        deletedAt: null,
        status: "SUBSCRIBED",
        ...(input.interest ? { interest: input.interest } : {}),
      },
      orderBy: { createdAt: "asc" },
      take: input.limit,
      select: { id: true },
    });
    if (picked.length === 0) return { batchId: null, invited: 0 };
    const batch = await tx.saasWaitlistInviteBatch.create({
      data: {
        waitlistId: listId,
        size: picked.length,
        interestFilter: input.interest ?? null,
        createdById: userId,
      },
      select: { id: true },
    });
    // A condição de estado repete na gravação: um convite concorrente não conta
    // duas vezes a mesma pessoa.
    const done = await tx.saasWaitlistEntry.updateMany({
      where: { id: { in: picked.map((p) => p.id) }, status: "SUBSCRIBED" },
      data: { status: "INVITED", inviteBatchId: batch.id, invitedAt: now },
    });
    return { batchId: batch.id, invited: done.count };
  });
}

/**
 * Conversão: o e-mail da lista concluiu o cadastro num produto. Efeito
 * secundário: NUNCA lança, para não derrubar o cadastro (CLAUDE.md, "ação do
 * cliente sempre se completa").
 */
export async function markWaitlistSignup(
  db: Db,
  email: string,
  productKey: string,
): Promise<number> {
  try {
    const r = await db.saasWaitlistEntry.updateMany({
      where: {
        emailCanonical: canonicalEmail(email),
        status: { in: ["SUBSCRIBED", "INVITED"] },
        deletedAt: null,
        waitlist: { productKey, deletedAt: null },
      },
      data: { status: "CONVERTED" },
    });
    return r.count;
  } catch {
    return 0;
  }
}

/**
 * Retenção: meses depois de a lista fechar, apaga o que identifica a pessoa.
 * Idempotente (só toca quem ainda não foi anonimizado) e em lotes pequenos.
 */
export async function anonymizeClosedWaitlists(
  db: Db,
  now: Date = new Date(),
  months: number = RETENTION_MONTHS,
): Promise<{ anonymized: number }> {
  const limit = new Date(now);
  limit.setUTCMonth(limit.getUTCMonth() - months);
  const rows = await db.saasWaitlistEntry.findMany({
    where: {
      anonymizedAt: null,
      waitlist: { status: "CLOSED", closedAt: { lte: limit } },
    },
    select: { id: true },
    take: 500,
  });
  for (const r of rows) {
    await db.saasWaitlistEntry.update({
      where: { id: r.id },
      data: {
        name: "Anonimizado",
        email: "anonimizado",
        // Único por lista; some o e-mail de verdade.
        emailCanonical: `anon:${r.id}`,
        interest: null,
        instagram: null,
        anonymizedAt: now,
      },
    });
  }
  return { anonymized: rows.length };
}
