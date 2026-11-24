/**
 * Comunicados administrativos ao cliente SaaS (Feature-053.2). O Master cria
 * aviso, manutenção ou novidade com público (produtos, pacotes, organizações),
 * janela e prioridade. Publicado, o job `saas-comunicados` o materializa em
 * `SaasClientNotification` por organização × produto elegível, com a chave
 * `broadcast:<id>:<org>:<produto>` (repetir não duplica). Agendado e encerrado
 * são DERIVADOS das datas; nada é gravado a mais por isso.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { loadEffectiveRights } from "@backend/lib/saas-catalog/repository";
import { AuthorizedOrganizationScope } from "@backend/lib/saas-catalog/scope";
import type { SaasProductKey } from "@backend/lib/saas-catalog/types";
import { sendClientEmail } from "./client-email";
import { notifyOrganization } from "./notify";
import { CLIENT_CATEGORIES, PRODUCTS, type ClientProduct } from "./types";
import { isSafeNotificationHref } from "./validation";
import { cleanText } from "@backend/lib/saas-help/validation";

type Db = PrismaClient | Prisma.TransactionClient;

export const BROADCAST_KINDS = ["NOTICE", "MAINTENANCE", "NEWS"] as const;
export type BroadcastKind = (typeof BROADCAST_KINDS)[number];
export const KIND_LABEL: Record<BroadcastKind, string> = {
  NOTICE: "Aviso",
  MAINTENANCE: "Manutenção",
  NEWS: "Novidade",
};

export type BroadcastState =
  | "DRAFT"
  | "SCHEDULED"
  | "LIVE"
  | "ENDED"
  | "CANCELED";

const text = (max: number) =>
  z.string().transform(cleanText).pipe(z.string().min(1).max(max));

// Forma SEM padrões: a edição parcial não pode preencher o que não veio (em Zod 4
// `.partial()` mantém os padrões e apagaria público, prioridade e marcas).
const shape = {
  kind: z.enum(BROADCAST_KINDS),
  category: z.enum(CLIENT_CATEGORIES),
  title: text(120),
  body: text(500),
  href: z.string().max(200).nullable().optional(),
  products: z.array(z.enum(PRODUCTS)).max(2),
  packages: z.array(z.string().min(1).max(30)).max(10),
  organizationIds: z.array(z.string().min(1).max(40)).max(200),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().nullable().optional(),
  priority: z.number().int().min(0).max(1),
  critical: z.boolean(),
  /** Também por e-mail ao titular (só quando o Master marca). */
  sendEmail: z.boolean(),
};
const base = z.object({
  ...shape,
  products: shape.products.default([]),
  packages: shape.packages.default([]),
  organizationIds: shape.organizationIds.default([]),
  priority: shape.priority.default(0),
  critical: shape.critical.default(false),
  sendEmail: shape.sendEmail.default(false),
});

function refine<T extends z.infer<typeof base> | Partial<z.infer<typeof base>>>(
  v: T,
  ctx: z.RefinementCtx,
) {
  if (v.endsAt && v.startsAt && v.endsAt <= v.startsAt) {
    ctx.addIssue({
      code: "custom",
      message: "o fim precisa ser depois do início",
      path: ["endsAt"],
    });
  }
  // O link vale nos produtos do público; sem produto escolhido, nos dois.
  const alvo: readonly ClientProduct[] = v.products?.length
    ? v.products
    : PRODUCTS;
  if (v.href && !alvo.every((p) => isSafeNotificationHref(p, v.href!))) {
    ctx.addIssue({
      code: "custom",
      message: "link fora do caminho de um dos produtos",
      path: ["href"],
    });
  }
}

export const broadcastCreateSchema = base.strict().superRefine(refine);
export const broadcastUpdateSchema = z
  .object(shape)
  .partial()
  .strict()
  .superRefine(refine);
export type BroadcastCreate = z.infer<typeof broadcastCreateSchema>;

export function broadcastState(
  b: { status: string; startsAt: Date; endsAt: Date | null },
  now: Date,
): BroadcastState {
  if (b.status === "CANCELED") return "CANCELED";
  if (b.status !== "PUBLISHED") return "DRAFT";
  if (b.startsAt > now) return "SCHEDULED";
  if (b.endsAt && b.endsAt <= now) return "ENDED";
  return "LIVE";
}

export interface BroadcastDTO {
  id: string;
  kind: BroadcastKind;
  category: string;
  title: string;
  body: string;
  href: string | null;
  products: string[];
  packages: string[];
  organizationIds: string[];
  startsAt: string;
  endsAt: string | null;
  priority: number;
  critical: boolean;
  sendEmail: boolean;
  state: BroadcastState;
  delivered: number;
}

function toDto(
  r: Prisma.SaasBroadcastGetPayload<object>,
  delivered: number,
  now: Date,
): BroadcastDTO {
  return {
    id: r.id,
    kind: r.kind as BroadcastKind,
    category: r.category,
    title: r.title,
    body: r.body,
    href: r.href,
    products: r.products,
    packages: r.packages,
    organizationIds: r.organizationIds,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt?.toISOString() ?? null,
    priority: r.priority,
    critical: r.critical,
    sendEmail: r.sendEmail,
    state: broadcastState(r, now),
    delivered,
  };
}

const alive = { deletedAt: null } as const;

export async function listBroadcasts(
  db: Db,
  now: Date = new Date(),
): Promise<BroadcastDTO[]> {
  const rows = await db.saasBroadcast.findMany({
    where: alive,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const counts = await Promise.all(
    rows.map((r) =>
      db.saasClientNotification.count({
        where: { dedupKey: { startsWith: `broadcast:${r.id}:` } },
      }),
    ),
  );
  return rows.map((r, i) => toDto(r, counts[i] ?? 0, now));
}

async function mustFind(db: Db, id: string) {
  const r = await db.saasBroadcast.findFirst({ where: { id, ...alive } });
  if (!r) throw new NotFoundError("comunicado inexistente");
  return r;
}

export async function createBroadcast(
  db: Db,
  input: BroadcastCreate,
  userId: string,
) {
  return db.saasBroadcast.create({
    data: {
      ...input,
      href: input.href ?? null,
      endsAt: input.endsAt ?? null,
      createdById: userId,
      updatedById: userId,
    },
    select: { id: true },
  });
}

/** Só rascunho muda; publicado já foi entregue (cancele e crie outro). */
export async function updateBroadcast(
  db: Db,
  id: string,
  patch: z.infer<typeof broadcastUpdateSchema>,
  userId: string,
) {
  const cur = await mustFind(db, id);
  if (cur.status !== "DRAFT") {
    throw new BadRequestError("só rascunho pode ser editado");
  }
  const merged = broadcastCreateSchema.safeParse({
    kind: cur.kind,
    category: cur.category,
    title: cur.title,
    body: cur.body,
    href: cur.href,
    products: cur.products,
    packages: cur.packages,
    organizationIds: cur.organizationIds,
    startsAt: cur.startsAt,
    endsAt: cur.endsAt,
    priority: cur.priority,
    critical: cur.critical,
    sendEmail: cur.sendEmail,
    ...patch,
  });
  if (!merged.success) {
    throw new BadRequestError(merged.error.issues[0]?.message ?? "inválido");
  }
  await db.saasBroadcast.update({
    where: { id },
    data: {
      ...merged.data,
      href: merged.data.href ?? null,
      endsAt: merged.data.endsAt ?? null,
      updatedById: userId,
    },
  });
}

export async function deleteBroadcast(db: Db, id: string, userId: string) {
  const cur = await mustFind(db, id);
  if (cur.status === "PUBLISHED") {
    throw new BadRequestError("cancele antes de excluir um publicado");
  }
  await db.saasBroadcast.update({
    where: { id },
    data: { deletedAt: new Date(), updatedById: userId },
  });
}

export async function publishBroadcast(db: Db, id: string, userId: string) {
  const cur = await mustFind(db, id);
  if (cur.status !== "DRAFT") {
    throw new BadRequestError("só rascunho pode ser publicado");
  }
  if (cur.endsAt && cur.endsAt <= new Date()) {
    throw new BadRequestError("a validade já passou");
  }
  await db.saasBroadcast.update({
    where: { id },
    data: { status: "PUBLISHED", updatedById: userId },
  });
}

/**
 * Cancelar encerra o que já foi entregue: as notificações ganham validade
 * agora (somem da lista e do contador; não são apagadas, para o histórico).
 */
export async function cancelBroadcast(
  db: Db,
  id: string,
  userId: string,
  now: Date = new Date(),
) {
  const cur = await mustFind(db, id);
  if (cur.status !== "PUBLISHED") {
    throw new BadRequestError("só publicado pode ser cancelado");
  }
  await db.saasBroadcast.update({
    where: { id },
    data: { status: "CANCELED", updatedById: userId },
  });
  await db.saasClientNotification.updateMany({
    where: {
      dedupKey: { startsWith: `broadcast:${id}:` },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    data: { expiresAt: now },
  });
}

/** Organizações × produtos do público do comunicado (resolvido no servidor). */
async function audience(
  db: Db,
  b: Prisma.SaasBroadcastGetPayload<object>,
  now: Date,
): Promise<Array<{ organizationId: string; productKey: ClientProduct }>> {
  const bindings = await db.saasOrganizationProduct.findMany({
    where: {
      ...(b.organizationIds.length
        ? { organizationId: { in: b.organizationIds } }
        : {}),
      product: {
        key: { in: b.products.length ? b.products : [...PRODUCTS] },
      },
    },
    select: { organizationId: true, product: { select: { key: true } } },
  });
  const out: Array<{ organizationId: string; productKey: ClientProduct }> = [];
  for (const row of bindings) {
    const productKey = row.product.key as ClientProduct;
    if (!PRODUCTS.includes(productKey)) continue;
    if (b.packages.length) {
      // Dado ruim de UMA organização não derruba a entrega das outras.
      try {
        const seg = await loadEffectiveRights(
          db,
          AuthorizedOrganizationScope.fromLoadedRow({
            id: row.organizationId,
          }),
          productKey as SaasProductKey,
          { now },
        );
        if (!b.packages.includes(seg.packageCode)) continue;
      } catch {
        continue;
      }
    }
    out.push({ organizationId: row.organizationId, productKey });
  }
  return out;
}

export interface MaterializeResult {
  broadcasts: number;
  created: number;
  duplicates: number;
  failed: number;
  /** E-mails de comunicado enviados nesta rodada. */
  emailed: number;
}

/**
 * Job `saas-comunicados`: entrega os publicados e ainda não vencidos. Quem
 * entrou no público depois (nova organização, mudança de pacote) é alcançado na
 * rodada seguinte; quem já recebeu cai em `duplicate`. Agendado é gravado já
 * com `startsAt` futuro: a notificação só aparece na hora certa.
 */
export async function materializeBroadcasts(
  db: Db,
  now: Date = new Date(),
): Promise<MaterializeResult> {
  const rows = await db.saasBroadcast.findMany({
    where: {
      ...alive,
      status: "PUBLISHED",
      OR: [{ endsAt: null }, { endsAt: { gt: now } }],
    },
    take: 50,
  });
  const result: MaterializeResult = {
    broadcasts: rows.length,
    created: 0,
    duplicates: 0,
    failed: 0,
    emailed: 0,
  };
  for (const b of rows) {
    const targets = await audience(db, b, now);
    for (const t of targets) {
      // Com e-mail, só entrega na hora marcada: a mensagem não sai antes.
      if (b.sendEmail && b.startsAt > now) continue;
      const r = await notifyOrganization(db, {
        organizationId: t.organizationId,
        productKey: t.productKey,
        category: b.category,
        critical: b.critical,
        priority: b.priority,
        title: b.title,
        body: b.body,
        href: b.href,
        startsAt: b.startsAt,
        expiresAt: b.endsAt,
        source: "broadcast",
        dedupKey: `broadcast:${b.id}:${t.organizationId}:${t.productKey}`,
      });
      if (r.kind === "created") {
        result.created += 1;
        if (
          b.sendEmail &&
          (await sendClientEmail(db, {
            organizationId: t.organizationId,
            productKey: t.productKey,
            title: b.title,
            body: b.body,
          }))
        ) {
          result.emailed += 1;
        }
      } else if (r.kind === "duplicate") result.duplicates += 1;
      else result.failed += 1;
    }
  }
  return result;
}
