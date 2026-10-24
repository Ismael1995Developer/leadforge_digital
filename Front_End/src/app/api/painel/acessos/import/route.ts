import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { importAccesses } from "@backend/lib/acessos/repository";
import { parseAccessImportCsv } from "@backend/lib/acessos/import";
import { createAccessSchema } from "@backend/lib/acessos/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 1024 * 1024;

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new BadRequestError("Envie um arquivo CSV exportado pelo Excel.");
    }
    if (file.size <= 0) throw new BadRequestError("Arquivo vazio.");
    if (file.size > MAX_IMPORT_BYTES) {
      throw new BadRequestError("Arquivo acima do limite de 1 MB.");
    }
    if (file.name.toLowerCase().endsWith(".xlsx")) {
      throw new BadRequestError(
        "Salve a planilha como CSV antes de importar. O modelo baixado ja vem nesse formato.",
      );
    }

    const text = await file.text();
    const rows = parseAccessImportCsv(text);
    const validRows = [];
    const errors: string[] = [];

    for (const row of rows) {
      const parsed = createAccessSchema.safeParse(row.data);
      if (parsed.success) {
        validRows.push({ line: row.line, data: parsed.data });
      } else {
        errors.push(
          `Linha ${row.line}: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
    }

    if (validRows.length === 0) {
      throw new BadRequestError(
        errors[0] ?? "Nenhum acesso valido encontrado na planilha.",
      );
    }

    const result = await importAccesses(validRows, user.id);
    return NextResponse.json({
      result: {
        ...result,
        skipped: errors.length,
        errors,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
