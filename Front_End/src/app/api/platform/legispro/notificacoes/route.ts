import { NextRequest } from "next/server";
import { z } from "zod";
import { BadRequestError } from "@backend/lib/api-errors";
import {
  archive,
  countUnread,
  listNotifications,
  listPreferences,
  listQuerySchema,
  markAllRead,
  markRead,
  preferenceSchema,
  setPreference,
} from "@backend/lib/saas-client-notifications/repository";
import {
  ALWAYS_ON,
  LEGISPRO_CATEGORIES,
  SUBJECT_PATTERN,
} from "@backend/lib/saas-client-notifications/types";
import { legisproReadRoute, legisproWriteRoute } from "../read-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Só pessoas do LegisPro (`lp:<id>`); a organização vem do slug autenticado. */
const subjectSchema = z
  .string()
  .regex(SUBJECT_PATTERN)
  .refine((s) => s.startsWith("lp:"));

/**
 * Rota de MÁQUINA (Feature-053.4): central de notificações do escritório no
 * LegisPro. O LegisPro autentica a pessoa (administrador do escritório) e
 * informa `sujeito=lp:<id>`; a LeadForge confia no segredo da plataforma, mas
 * a organização é SEMPRE a do slug, então notificação de outra organização é
 * 404 e nunca aparece.
 *
 * GET ?tenantSlug&sujeito&modo=lista|contagem|preferencias [&categoria&arquivadas=1&limite]
 * POST ?tenantSlug  { sujeito, acao: ler|arquivar|ler-todas|preferencia, … }
 */
export function GET(req: NextRequest) {
  return legisproReadRoute(req, "notificacoes", async (db, organizationId) => {
    const p = req.nextUrl.searchParams;
    const subject = subjectSchema.safeParse(p.get("sujeito"));
    if (!subject.success) throw new BadRequestError("sujeito inválido");
    const subjectKey = subject.data;
    const modo = p.get("modo") ?? "lista";

    if (modo === "contagem") {
      return {
        unread: await countUnread(
          db,
          organizationId,
          subjectKey,
          new Date(),
          LEGISPRO_CATEGORIES,
        ),
      };
    }
    if (modo === "preferencias") {
      return {
        items: await listPreferences(
          db,
          organizationId,
          subjectKey,
          LEGISPRO_CATEGORIES,
        ),
      };
    }
    if (modo !== "lista") throw new BadRequestError("modo inválido");

    const query = listQuerySchema.safeParse({
      ...(p.get("categoria") ? { category: p.get("categoria") } : {}),
      archived: p.get("arquivadas") === "1",
      ...(p.get("limite") ? { limit: Number(p.get("limite")) } : {}),
    });
    if (!query.success) throw new BadRequestError("filtro inválido");
    const [items, unread] = await Promise.all([
      listNotifications(
        db,
        organizationId,
        subjectKey,
        query.data,
        new Date(),
        LEGISPRO_CATEGORIES,
      ),
      countUnread(
        db,
        organizationId,
        subjectKey,
        new Date(),
        LEGISPRO_CATEGORIES,
      ),
    ]);
    return { items, unread };
  });
}

const bodySchema = z.discriminatedUnion("acao", [
  z
    .object({
      acao: z.enum(["ler", "arquivar"]),
      sujeito: subjectSchema,
      id: z.string().min(1).max(40),
    })
    .strict(),
  z.object({ acao: z.literal("ler-todas"), sujeito: subjectSchema }).strict(),
  z
    .object({
      acao: z.literal("preferencia"),
      sujeito: subjectSchema,
      preferencia: preferenceSchema,
    })
    .strict(),
]);

export function POST(req: NextRequest) {
  return legisproWriteRoute(
    req,
    "notificacoes",
    bodySchema,
    async (db, organizationId, data) => {
      if (data.acao === "ler-todas") {
        return {
          marked: await markAllRead(
            db,
            organizationId,
            data.sujeito,
            new Date(),
            LEGISPRO_CATEGORIES,
          ),
        };
      }
      if (data.acao === "preferencia") {
        if (!LEGISPRO_CATEGORIES.includes(data.preferencia.category)) {
          throw new BadRequestError("categoria indisponível");
        }
        if (
          !data.preferencia.enabled &&
          ALWAYS_ON.includes(data.preferencia.category)
        ) {
          throw new BadRequestError("categoria não pode ser desligada");
        }
        await setPreference(db, organizationId, data.sujeito, data.preferencia);
        return { ok: true };
      }
      const run = data.acao === "ler" ? markRead : archive;
      await run(db, organizationId, data.sujeito, data.id);
      return { ok: true };
    },
  );
}
