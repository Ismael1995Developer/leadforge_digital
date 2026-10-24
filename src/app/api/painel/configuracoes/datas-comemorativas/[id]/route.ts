import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { deleteCustomHoliday } from "@backend/lib/calendario-editorial/custom-holidays-repository";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireTenantAdmin();
    const { id } = await params;
    await deleteCustomHoliday(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
