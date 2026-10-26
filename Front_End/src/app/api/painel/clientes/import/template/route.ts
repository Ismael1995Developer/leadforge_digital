import { NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import {
  CLIENT_IMPORT_TEMPLATE,
  CLIENT_IMPORT_TEMPLATE_FILENAME,
} from "@backend/lib/clientes/import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    return new NextResponse(CLIENT_IMPORT_TEMPLATE, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${CLIENT_IMPORT_TEMPLATE_FILENAME}"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
