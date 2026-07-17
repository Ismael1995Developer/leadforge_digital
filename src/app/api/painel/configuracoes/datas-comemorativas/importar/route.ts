import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { importCustomHolidays } from "@/lib/calendario-editorial/custom-holidays-repository";
import { customHolidayImportSchema } from "@/lib/calendario-editorial/custom-holidays-validation";
import * as XLSX from "xlsx";

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { error: "Arquivo não enviado." },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const wb = XLSX.read(buffer, { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) {
      return NextResponse.json({ error: "Planilha vazia." }, { status: 400 });
    }

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

    const items = rows
      .map((row) => {
        const nome = String(
          row["nome"] ??
            row["Nome"] ??
            row["NOME"] ??
            row["data_comemorativa"] ??
            "",
        ).trim();
        let monthDay = String(
          row["monthDay"] ?? row["dia"] ?? row["Dia"] ?? row["DIA"] ?? "",
        ).trim();

        if (!monthDay && (row["data"] ?? row["Data"] ?? row["DATA"])) {
          const raw = String(row["data"] ?? row["Data"] ?? row["DATA"]).trim();
          const match = raw.match(/(\d{2})[\/\-](\d{2})/);
          if (match) monthDay = `${match[1]}-${match[2]}`;
        }

        if (!nome || !monthDay) return null;
        return { monthDay, nome };
      })
      .filter(Boolean) as { monthDay: string; nome: string }[];

    if (items.length === 0) {
      return NextResponse.json(
        {
          error:
            'Nenhuma linha válida. A planilha precisa ter colunas "nome" e "dia" (MM-DD) ou "data" (DD/MM).',
        },
        { status: 400 },
      );
    }

    const validated = customHolidayImportSchema.parse(items);
    const result = await importCustomHolidays(validated);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
