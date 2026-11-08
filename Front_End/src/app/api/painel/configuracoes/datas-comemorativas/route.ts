import { NextRequest, NextResponse } from "next/server";
import { requireAgencyAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  listCustomHolidays,
  createCustomHoliday,
} from "@backend/lib/calendario-editorial/custom-holidays-repository";
import { customHolidayCreateSchema } from "@backend/lib/calendario-editorial/custom-holidays-validation";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

export async function GET() {
  try {
    await requireAgencyAuth();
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
