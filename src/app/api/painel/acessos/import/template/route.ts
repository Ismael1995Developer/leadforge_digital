import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import {
  ACCESS_IMPORT_TEMPLATE,
  ACCESS_IMPORT_TEMPLATE_FILENAME,
} from "@/lib/acessos/import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAuth();
    return new NextResponse(ACCESS_IMPORT_TEMPLATE, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${ACCESS_IMPORT_TEMPLATE_FILENAME}"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
