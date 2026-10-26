/**
 * POST /api/painel/clientes/import — cria clientes em massa a partir de
 * CSV / Excel / XML. Linhas com CPF/CNPJ, e-mail ou telefone já existentes
 * (ou repetidos na planilha) são puladas. Reserva Next; Nest em
 * `ClientesController.importar` quando o prefixo estiver ativo.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { BadRequestError, handleApiError } from "@backend/lib/api";
import { parseClientImportBuffer } from "@backend/lib/clientes/import";
import { importClients } from "@backend/lib/clientes/repository";
import { createClientSchema } from "@backend/lib/clientes/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new BadRequestError(
        "Envie um arquivo CSV, Excel (.xlsx) ou XML com os clientes.",
      );
    }
    if (file.size <= 0) throw new BadRequestError("Arquivo vazio.");
    if (file.size > MAX_IMPORT_BYTES) {
      throw new BadRequestError("Arquivo acima do limite de 2 MB.");
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const rows = parseClientImportBuffer(buffer, file.name || "clientes.csv");
    const validRows = [];
    const errors: string[] = [];

    for (const row of rows) {
      const parsed = createClientSchema.safeParse(row.data);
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
        errors[0] ?? "Nenhum cliente válido encontrado na planilha.",
      );
    }

    const result = await importClients(validRows, user.id);
    return NextResponse.json({
      result: {
        ...result,
        skipped: result.skipped + errors.length,
        errors: [...errors, ...result.errors],
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
