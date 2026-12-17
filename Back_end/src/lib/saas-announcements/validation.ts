/**
 * Entrada dos anúncios (Feature-019.6). Texto puro: o título e o corpo nunca
 * viram HTML (a tela renderiza como texto) e o link só pode ser `https`.
 */

import { z } from "zod";
import { validateAnnouncementHtml } from "./html";
import {
  ANNOUNCEMENT_PLACEMENTS,
  ANNOUNCEMENT_FORMATS,
  ANNOUNCEMENT_KINDS,
  ANNOUNCEMENT_STATUSES,
  MAINTENANCE_TARGETS,
} from "./types";

const CONTROL_ANY = /[\u0000-\u001F]/;
// O corpo pode ter quebra de linha (\n e \r); o resto dos controles não.
const CONTROL_BODY = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;

const plain = (max: number, multiline = false) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !(multiline ? CONTROL_BODY : CONTROL_ANY).test(v), {
      message: "texto inválido",
    });

const httpsUrl = z
  .string()
  .trim()
  .max(300)
  .refine(
    (v) => {
      try {
        return new URL(v).protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "o link precisa ser https" },
  );

/** HTML do anúncio (Feature-039): recusa por lista de permissão, ver html.ts. */
const htmlBody = z
  .string()
  .trim()
  .min(1)
  .superRefine((value, ctx) => {
    for (const message of validateAnnouncementHtml(value)) {
      ctx.addIssue({ code: "custom", message });
    }
  });

const isoDate = z.string().datetime({ offset: true });

/** Campos sem padrão: a edição parcial nunca preenche o que não veio. */
const rawShape = {
  kind: z.enum(ANNOUNCEMENT_KINDS),
  format: z.enum(ANNOUNCEMENT_FORMATS),
  status: z.enum(ANNOUNCEMENT_STATUSES),
  title: plain(80),
  /** Anúncio em código (Feature-039) dispensa o texto: vazio é aceito aqui e
   * a criação exige texto OU código (`requireTextOrCode`). */
  body: z
    .string()
    .trim()
    .max(280)
    .refine((v) => !CONTROL_BODY.test(v), { message: "texto inválido" }),
  bodyHtml: htmlBody.nullable(),
  placements: z
    .array(z.enum(ANNOUNCEMENT_PLACEMENTS))
    .max(ANNOUNCEMENT_PLACEMENTS.length),
  couponCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,40}$/)
    .nullable(),
  linkLabel: plain(30).nullable(),
  linkUrl: httpsUrl.nullable(),
  packages: z.array(z.enum(["free", "plus", "premium"])).max(3),
  products: z.array(z.enum(["leadforge_flow", "erp_juridico"])).max(2),
  startsAt: isoDate.nullable(),
  endsAt: isoDate.nullable(),
  priority: z.number().int().min(-100).max(100),
};

interface Linkable {
  linkUrl?: string | null;
  linkLabel?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

function refineShape(v: Linkable, ctx: z.RefinementCtx) {
  if (Boolean(v.linkUrl) !== Boolean(v.linkLabel)) {
    ctx.addIssue({
      code: "custom",
      path: ["linkLabel"],
      message: "informe o texto e o endereço do link juntos",
    });
  }
  if (
    v.startsAt &&
    v.endsAt &&
    new Date(v.endsAt).getTime() <= new Date(v.startsAt).getTime()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["endsAt"],
      message: "o fim precisa ser depois do início",
    });
  }
}

/**
 * Sem código, o texto é o conteúdo e continua obrigatório (novidade e anúncio
 * antigo só em texto). A edição relê o resultado inteiro com o schema de
 * criação (`repository.ts`), então a regra vale para os dois caminhos.
 */
function requireTextOrCode(
  v: { body: string; bodyHtml?: string | null },
  ctx: z.RefinementCtx,
) {
  if (!v.body && !v.bodyHtml) {
    ctx.addIssue({
      code: "custom",
      path: ["body"],
      message: "informe o texto ou o código do anúncio",
    });
  }
}

/** Criação: os padrões só existem aqui. */
export const announcementCreateSchema = z
  .object({
    kind: rawShape.kind.default("PROMO"),
    format: rawShape.format,
    status: rawShape.status.default("DRAFT"),
    title: rawShape.title,
    body: rawShape.body,
    bodyHtml: rawShape.bodyHtml.optional(),
    placements: rawShape.placements.default([]),
    couponCode: rawShape.couponCode.optional(),
    linkLabel: rawShape.linkLabel.optional(),
    linkUrl: rawShape.linkUrl.optional(),
    packages: rawShape.packages.default([]),
    products: rawShape.products.default([]),
    startsAt: rawShape.startsAt.optional(),
    endsAt: rawShape.endsAt.optional(),
    priority: rawShape.priority.default(0),
  })
  .strict()
  .superRefine(refineShape)
  .superRefine(requireTextOrCode);

/**
 * Edição: todos os campos opcionais e SEM padrão (o que não veio não muda); o
 * servidor revalida o resultado inteiro com o schema de criação.
 */
export const announcementUpdateSchema = z
  .object({
    kind: rawShape.kind.optional(),
    format: rawShape.format.optional(),
    status: rawShape.status.optional(),
    title: rawShape.title.optional(),
    body: rawShape.body.optional(),
    bodyHtml: rawShape.bodyHtml.optional(),
    placements: rawShape.placements.optional(),
    couponCode: rawShape.couponCode.optional(),
    linkLabel: rawShape.linkLabel.optional(),
    linkUrl: rawShape.linkUrl.optional(),
    packages: rawShape.packages.optional(),
    products: rawShape.products.optional(),
    startsAt: rawShape.startsAt.optional(),
    endsAt: rawShape.endsAt.optional(),
    priority: rawShape.priority.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" })
  .superRefine(refineShape);

export const announcementIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9]{20,32}$/);

export type AnnouncementCreate = z.infer<typeof announcementCreateSchema>;
export type AnnouncementUpdate = z.infer<typeof announcementUpdateSchema>;

/* ------------------------- Feature-064: manutenção programada ------------------------- */

/**
 * Campos sem padrão (a edição parcial nunca preenche o que não veio). Texto
 * puro: o aviso não aceita HTML nem link. As datas chegam em ISO com fuso; a
 * tela converte o horário de America/Sao_Paulo antes de enviar.
 */
const maintenanceShape = {
  active: z.boolean(),
  target: z.enum(MAINTENANCE_TARGETS),
  title: plain(80),
  body: plain(500, true),
  maintenanceStartsAt: isoDate,
  maintenanceEndsAt: isoDate.nullable(),
  showPopup: z.boolean(),
  expiresAt: isoDate,
};

interface MaintenanceDates {
  maintenanceStartsAt?: string;
  maintenanceEndsAt?: string | null;
}

function refineMaintenance(v: MaintenanceDates, ctx: z.RefinementCtx) {
  if (
    v.maintenanceStartsAt &&
    v.maintenanceEndsAt &&
    new Date(v.maintenanceEndsAt).getTime() <=
      new Date(v.maintenanceStartsAt).getTime()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["maintenanceEndsAt"],
      message: "a previsão de encerramento precisa ser depois do início",
    });
  }
}

export const maintenanceCreateSchema = z
  .object({
    ...maintenanceShape,
    maintenanceEndsAt: maintenanceShape.maintenanceEndsAt.default(null),
    showPopup: maintenanceShape.showPopup.default(true),
  })
  .strict()
  .superRefine(refineMaintenance);

export const maintenanceUpdateSchema = z
  .object({
    active: maintenanceShape.active.optional(),
    target: maintenanceShape.target.optional(),
    title: maintenanceShape.title.optional(),
    body: maintenanceShape.body.optional(),
    maintenanceStartsAt: maintenanceShape.maintenanceStartsAt.optional(),
    maintenanceEndsAt: maintenanceShape.maintenanceEndsAt.optional(),
    showPopup: maintenanceShape.showPopup.optional(),
    expiresAt: maintenanceShape.expiresAt.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "nada para alterar" })
  .superRefine(refineMaintenance);

export const maintenanceActiveSchema = z
  .object({ active: z.boolean() })
  .strict();

export type MaintenanceCreate = z.infer<typeof maintenanceCreateSchema>;
export type MaintenanceUpdate = z.infer<typeof maintenanceUpdateSchema>;
