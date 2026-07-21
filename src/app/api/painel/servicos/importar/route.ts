/**
 * POST /api/painel/servicos/importar — cria serviços em massa a partir de uma
 * planilha (.csv/.xlsx). Cada linha é validada individualmente com o mesmo
 * schema do formulário; linhas inválidas são reportadas mas não travam as
 * demais. Nomes já existentes no espaço são pulados (ver importServices).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-guard";
import { handleApiError } from "@/lib/api";
import { importServices } from "@/lib/comercial/repository";
import { createServiceSchema } from "@/lib/comercial/validation";
import { SERVICE_TYPE_LABELS, RECURRENCE_LABELS } from "@/lib/comercial/types";
import { SERVICE_CATEGORIES } from "@/lib/precifica/categorias-servico";
import * as XLSX from "xlsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPE_CODES = Object.keys(SERVICE_TYPE_LABELS);
const RECURRENCE_CODES = Object.keys(RECURRENCE_LABELS);
const TYPE_BY_LABEL = new Map(
  Object.entries(SERVICE_TYPE_LABELS).map(([code, label]) => [
    label.toLowerCase(),
    code,
  ]),
);
/**
 * A coluna "tipo" ainda usa os rótulos legados (Recorrente/Setup/Avulso/
 * Consultoria/Manutenção) — mapeia pra Natureza (campo que substituiu o
 * "Tipo" no formulário, ver ServicoForm.tsx). Setup/Avulso/Consultoria não
 * têm recorrência própria → Avulso; Manutenção é tipicamente contínua →
 * Recorrente.
 */
const TYPE_TO_NATURE: Record<string, string> = {
  RECURRING: "RECORRENTE",
  SETUP: "AVULSO",
  ONE_OFF: "AVULSO",
  CONSULTING: "AVULSO",
  MAINTENANCE: "RECORRENTE",
};
const RECURRENCE_BY_LABEL = new Map(
  Object.entries(RECURRENCE_LABELS).map(([code, label]) => [
    label.toLowerCase(),
    code,
  ]),
);
const CATEGORY_BY_LABEL = new Map(
  SERVICE_CATEGORIES.map((c) => [c.name.toLowerCase(), c.id]),
);

function resolveCategory(raw: unknown): string | undefined {
  const v = String(raw ?? "").trim();
  if (!v) return undefined;
  if (SERVICE_CATEGORIES.some((c) => c.id === v.toLowerCase()))
    return v.toLowerCase();
  return CATEGORY_BY_LABEL.get(v.toLowerCase());
}

/** Lê uma coluna aceitando variações de caixa (nome/Nome/NOME). */
function pick(row: Record<string, unknown>, key: string): unknown {
  const cap = key.charAt(0).toUpperCase() + key.slice(1);
  const value = row[key] ?? row[cap] ?? row[key.toUpperCase()];
  return value === "" ? undefined : value;
}

function resolveEnum(
  raw: unknown,
  codes: string[],
  byLabel: Map<string, string>,
): string | undefined {
  const v = String(raw ?? "").trim();
  if (!v) return undefined;
  const upper = v.toUpperCase();
  if (codes.includes(upper)) return upper;
  return byLabel.get(v.toLowerCase());
}

function resolveActive(raw: unknown): boolean | undefined {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!v) return undefined;
  if (["sim", "s", "true", "1", "ativo"].includes(v)) return true;
  if (["não", "nao", "n", "false", "0", "inativo"].includes(v)) return false;
  return undefined;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth();

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { error: "Arquivo não enviado." },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    // codepage 65001 (UTF-8) — sem isso, CSV com acentos vem corrompido
    // (o parser assume Latin-1 por padrão para texto puro).
    const wb = XLSX.read(buffer, { type: "buffer", codepage: 65001 });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    if (!sheet) {
      return NextResponse.json({ error: "Planilha vazia." }, { status: 400 });
    }

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);

    const valid: ReturnType<typeof createServiceSchema.parse>[] = [];
    const rowErrors: string[] = [];

    rows.forEach((row, i) => {
      const line = i + 2; // +1 cabeçalho, +1 índice 1-based
      const name = String(pick(row, "nome") ?? "").trim();
      if (!name) return; // linha em branco — ignora

      const legacyType = resolveEnum(
        pick(row, "tipo"),
        TYPE_CODES,
        TYPE_BY_LABEL,
      );
      const raw = {
        name,
        categoryId: resolveCategory(pick(row, "categoria")),
        nature: legacyType ? TYPE_TO_NATURE[legacyType] : undefined,
        recurrence: resolveEnum(
          pick(row, "recorrencia"),
          RECURRENCE_CODES,
          RECURRENCE_BY_LABEL,
        ),
        minPrice: pick(row, "preco_minimo"),
        idealPrice: pick(row, "preco_ideal"),
        premiumPrice: pick(row, "preco_premium"),
        description: pick(row, "descricao"),
        active: resolveActive(pick(row, "ativo")),
      };

      const parsed = createServiceSchema.safeParse(raw);
      if (!parsed.success) {
        rowErrors.push(
          `Linha ${line} (${name}): ${parsed.error.issues[0]?.message ?? "dados inválidos"}`,
        );
        return;
      }
      valid.push(parsed.data);
    });

    if (valid.length === 0) {
      return NextResponse.json(
        {
          error:
            rowErrors[0] ??
            'Nenhuma linha válida. A planilha precisa ter ao menos a coluna "nome".',
          issues: rowErrors,
        },
        { status: 400 },
      );
    }

    const result = await importServices(valid, user.id);
    return NextResponse.json({ ...result, errors: rowErrors });
  } catch (err) {
    return handleApiError(err);
  }
}
