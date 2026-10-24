import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listClients,
  listClientOptions,
  listClientOptionsSearch,
  createClient,
} from "@backend/lib/clientes/repository";
import { createClientSchema } from "@backend/lib/clientes/validation";
import type { ClientStatus } from "@backend/lib/clientes/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_STATUS: ClientStatus[] = [
  "LEAD",
  "NEGOTIATION",
  "ACTIVE",
  "PAUSED",
  "CANCELLED",
];

/** GET /api/painel/clientes — lista paginada + filtros + estatísticas. */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();

    const { searchParams } = new URL(req.url);
    // Modo leve para os selects de vínculo: todos os clientes (id+nome), sem
    // paginação — evita o bug de só a 1ª página aparecer no dropdown.
    if (searchParams.get("all") === "1") {
      const clients = await listClientOptions();
      return NextResponse.json({ clients });
    }
    // Modo leve/limitado pra selects com busca (PR10) — nunca a lista
    // inteira: `?options=1` sozinho já limita, `q` refina.
    if (searchParams.get("options") === "1") {
      const optionsQ = searchParams.get("q")?.trim() || undefined;
      const clients = await listClientOptionsSearch(optionsQ);
      return NextResponse.json({ clients });
    }
    const q = searchParams.get("q")?.trim() || undefined;
    const statusParam = searchParams.get("status");
    const status = VALID_STATUS.includes(statusParam as ClientStatus)
      ? (statusParam as ClientStatus)
      : undefined;
    const segment = searchParams.get("segment")?.trim() || undefined;
    const page = Math.max(1, Number(searchParams.get("page")) || 1);

    const result = await listClients({ q, status, segment, page });
    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}

/** POST /api/painel/clientes — cria um novo cliente. */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();

    const parsed = createClientSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const client = await createClient(parsed.data, user.id);
    return NextResponse.json({ client }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
