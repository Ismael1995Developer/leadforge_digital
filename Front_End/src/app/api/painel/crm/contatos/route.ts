import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listCrmContacts,
  findCrmContactDuplicates,
  createCrmContact,
} from "@backend/lib/crm/contacts/repository";
import { createCrmContactSchema } from "@backend/lib/crm/contacts/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/painel/crm/contatos — lista contatos do espaço (+ filtros). */
export async function GET(req: NextRequest) {
  try {
    await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim() || undefined;
    const clientId = searchParams.get("clientId")?.trim() || undefined;
    const contacts = await listCrmContacts({ q, clientId });
    return NextResponse.json({ contacts });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/painel/crm/contatos — cria um contato.
 * Sem `force: true`, se e-mail/telefone/whatsapp já existir em outro contato
 * do espaço, devolve 409 com a lista de possíveis duplicatas em vez de criar
 * — a UI decide se avisa e deixa o usuário confirmar (item 1 do briefing).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const body = await req.json();
    const { force, ...rest } = body ?? {};
    const parsed = createCrmContactSchema.safeParse(rest);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    if (!force) {
      const duplicates = await findCrmContactDuplicates({
        email: parsed.data.email,
        phone: parsed.data.phone,
        whatsapp: parsed.data.whatsapp,
      });
      if (duplicates.length > 0) {
        return NextResponse.json(
          {
            error:
              "Já existe um contato com este e-mail, telefone ou WhatsApp.",
            duplicates,
          },
          { status: 409 },
        );
      }
    }

    const contact = await createCrmContact(parsed.data, user.id);
    return NextResponse.json({ contact }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
