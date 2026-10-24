import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError, NotFoundError } from "@backend/lib/api";
import {
  getCrmContact,
  updateCrmContact,
  softDeleteCrmContact,
  findCrmContactDuplicates,
} from "@backend/lib/crm/contacts/repository";
import { updateCrmContactSchema } from "@backend/lib/crm/contacts/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const contact = await getCrmContact(id);
    if (!contact) throw new NotFoundError("Contato não encontrado");
    return NextResponse.json({ contact });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    const body = await req.json();
    const { force, ...rest } = body ?? {};
    const parsed = updateCrmContactSchema.safeParse(rest);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    if (
      !force &&
      (parsed.data.email || parsed.data.phone || parsed.data.whatsapp)
    ) {
      const duplicates = await findCrmContactDuplicates({
        email: parsed.data.email,
        phone: parsed.data.phone,
        whatsapp: parsed.data.whatsapp,
        excludeId: id,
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

    const contact = await updateCrmContact(id, parsed.data);
    return NextResponse.json({ contact });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireAuth();
    const { id } = await params;
    await softDeleteCrmContact(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
