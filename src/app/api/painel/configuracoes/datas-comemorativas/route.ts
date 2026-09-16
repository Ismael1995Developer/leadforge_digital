import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  listCustomHolidays,
  createCustomHoliday,
} from "@/lib/calendario-editorial/custom-holidays-repository";
import { customHolidayCreateSchema } from "@/lib/calendario-editorial/custom-holidays-validation";
import { requireTenantAdmin } from "@/lib/tenant/ownership";

export async function GET() {
  try {
    await requireAuth();
    const holidays = await listCustomHolidays();
    return NextResponse.json({ holidays });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();
    const body = await req.json();
    const input = customHolidayCreateSchema.parse(body);
    const holiday = await createCustomHoliday(input);
    return NextResponse.json({ holiday }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
