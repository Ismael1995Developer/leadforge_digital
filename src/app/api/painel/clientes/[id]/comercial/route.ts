import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  getClientOverview,
  listClientDeals,
  listClientProposals,
  listClientContracts,
  listClientInvoices,
  listClientTasks,
  listClientMeetings,
} from "@backend/lib/clientes/comercial";
import { CLIENT_COMERCIAL_SECTIONS } from "@backend/lib/clientes/comercial.types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// PR13 (auditoria §24): `section`/`page` sempre validados por
// allowlist/Zod — nunca interpolados em nome de tabela/query. Switch
// explícito abaixo cobre exatamente os 7 valores aceitos.
// Correção pós-#296, item 10: `page` acima de um limite razoável é abuso de
// recurso puro em paginação offset (força o Postgres a pular todas as
// páginas anteriores) — nunca aceita `pageSize` do browser (sempre fixo em
// `PAGE_SIZE`, `@backend/lib/clientes/comercial.ts`).
const MAX_PAGE = 1000;
const querySchema = z.object({
  section: z.enum(CLIENT_COMERCIAL_SECTIONS).default("overview"),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
});

/**
 * GET /api/painel/clientes/[id]/comercial?section=...&page=...
 *
 * Endpoint ÚNICO da ficha comercial (auditoria §4/arquitetura opção B) —
 * `overview` devolve os cards pequenos; as demais seções (`deals`,
 * `proposals`, `contracts`, `invoices`, `tasks`, `meetings`) são listas
 * paginadas, carregadas lazy pelas tabs correspondentes. Toda a
 * autorização (Client-âncora, tenant/space, `showCrm`) vive em
 * `getClientOverview`/`listClient*` (`@backend/lib/clientes/comercial`) — este
 * handler só valida o formato da query e faz o dispatch.
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      section: searchParams.get("section") ?? undefined,
      page: searchParams.get("page") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parâmetros inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { section, page } = parsed.data;

    switch (section) {
      case "overview":
        return NextResponse.json({ overview: await getClientOverview(id) });
      case "deals":
        return NextResponse.json(await listClientDeals(id, page));
      case "proposals":
        return NextResponse.json(await listClientProposals(id, page));
      case "contracts":
        return NextResponse.json(await listClientContracts(id, page));
      case "invoices":
        return NextResponse.json(await listClientInvoices(id, page));
      case "tasks":
        return NextResponse.json(await listClientTasks(id, page));
      case "meetings":
        return NextResponse.json(await listClientMeetings(id, page));
      default:
        return NextResponse.json({ error: "Seção inválida." }, { status: 400 });
    }
  } catch (error) {
    return handleApiError(error);
  }
}
