import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@backend/lib/api";
import { importCustomHolidays } from "@backend/lib/calendario-editorial/custom-holidays-repository";
import { customHolidayImportSchema } from "@backend/lib/calendario-editorial/custom-holidays-validation";
import * as XLSX from "xlsx";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";

/**
 * O parser de CSV do xlsx sniffa valores como "09-13" ou "07/20" como datas e
 * devolve o serial numérico do Excel em vez do texto original. Convertemos de
 * volta para MM-DD (arredondando o serial — a conversão de string para data
 * introduz um resíduo de poucos segundos que pode fazer o dia "vazar" para o
 * dia anterior).
 */
function serialToMonthDay(serial: number): string | null {
  const parsed = XLSX.SSF.parse_date_code(Math.round(serial));
  if (!parsed) return null;
  return `${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
}

export async function POST(req: NextRequest) {
  try {
    await requireTenantAdmin();

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { error: "Arquivo não enviado." },
        { status: 400 },
      );
    }

    let buffer = Buffer.from(await file.arrayBuffer());
    // Excel "CSV UTF-8" grava BOM (EF BB BF) no início do arquivo; com
    // codepage 65001 o parser corta 3 caracteres (e não 3 bytes) do texto
    // decodificado e corrompe o primeiro cabeçalho ("nome" vira "me"),
    // fazendo todas as linhas serem puladas — remove o BOM antes do parse.
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
      buffer = buffer.subarray(3);
    }
    // codepage 65001 (UTF-8) — sem isso, CSV com acentos vem corrompido
    // (o parser assume Latin-1 por padrão para texto puro).
    const wb = XLSX.read(buffer, { type: "buffer", codepage: 65001 });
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
        const diaRaw =
          row["monthDay"] ?? row["dia"] ?? row["Dia"] ?? row["DIA"];
        let monthDay =
          typeof diaRaw === "number"
            ? (serialToMonthDay(diaRaw) ?? "")
            : String(diaRaw ?? "").trim();

        if (!monthDay) {
          const dataRaw = row["data"] ?? row["Data"] ?? row["DATA"];
          if (typeof dataRaw === "number") {
            monthDay = serialToMonthDay(dataRaw) ?? "";
          } else if (dataRaw != null) {
            const raw = String(dataRaw).trim();
            const match = raw.match(/(\d{2})[\/\-](\d{2})/);
            // "data" é DD/MM (match[1]=dia, match[2]=mês) — monthDay interno é MM-DD.
            if (match) monthDay = `${match[2]}-${match[1]}`;
          }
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
