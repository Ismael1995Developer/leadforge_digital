import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { deleteCustomHoliday } from "@/lib/calendario-editorial/custom-holidays-repository";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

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
