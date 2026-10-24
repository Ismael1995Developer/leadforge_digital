/**
 * POST /api/painel/servicos/importar — cria serviços em massa a partir de uma
 * planilha (.csv/.xlsx). Cada linha é validada individualmente com o mesmo
 * schema do formulário; linhas inválidas são reportadas mas não travam as
 * demais. Nomes já existentes no espaço são pulados (ver importServices).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@backend/lib/auth-guard";
import { handleApiError } from "@backend/lib/api";
import { importServices } from "@backend/lib/comercial/repository";
import { createServiceSchema } from "@backend/lib/comercial/validation";
import {
  SERVICE_TYPE_LABELS,
  RECURRENCE_LABELS,
} from "@backend/lib/comercial/types";
import { SERVICE_CATEGORIES } from "@backend/lib/precifica/categorias-servico";
import { TECHNICAL_AREAS } from "@backend/lib/precifica/areas-tecnicas";
import { COMPLEXITY_PROFILES } from "@backend/lib/precifica/complexidade";
import { listSlaProfiles } from "@backend/lib/precifica/catalogo";
import {
  BILLING_TYPES,
  BILLING_TYPE_LABELS,
  SERVICE_NATURE_LABELS,
} from "@backend/lib/precifica/catalogo-types";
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
const AREA_BY_LABEL = new Map(
  TECHNICAL_AREAS.map((a) => [a.name.toLowerCase(), a.id]),
);
const COMPLEXITY_BY_LABEL = new Map(
  COMPLEXITY_PROFILES.map((c) => [c.name.toLowerCase(), c.id]),
);
const NATURE_CODES = Object.keys(SERVICE_NATURE_LABELS);
const NATURE_BY_LABEL = new Map(
  Object.entries(SERVICE_NATURE_LABELS).map(([code, label]) => [
    label.toLowerCase(),
    code,
  ]),
);
const BILLING_BY_LABEL = new Map(
  Object.entries(BILLING_TYPE_LABELS).map(([code, label]) => [
    label.toLowerCase(),
    code,
  ]),
);

/** Resolve por slug/id (ex.: "design") ou pelo nome exibido (ex.: "Design e criação visual"). */
function resolveBySlugOrLabel(
  raw: unknown,
  validIds: string[],
  byLabel: Map<string, string>,
): string | undefined {
  const v = String(raw ?? "").trim();
  if (!v) return undefined;
  if (validIds.includes(v.toLowerCase())) return v.toLowerCase();
  return byLabel.get(v.toLowerCase());
}

function resolveCategory(raw: unknown): string | undefined {
  return resolveBySlugOrLabel(
    raw,
    SERVICE_CATEGORIES.map((c) => c.id),
    CATEGORY_BY_LABEL,
  );
}

function resolveArea(raw: unknown): string | undefined {
  return resolveBySlugOrLabel(
    raw,
    TECHNICAL_AREAS.map((a) => a.id),
    AREA_BY_LABEL,
  );
}

function resolveComplexity(raw: unknown): string | undefined {
  return resolveBySlugOrLabel(
    raw,
    COMPLEXITY_PROFILES.map((c) => c.id),
    COMPLEXITY_BY_LABEL,
  );
}

/** SLA é cadastro do usuário (por espaço) — resolvido só por nome, sem id fixo. */
function resolveSla(
  raw: unknown,
  slaByName: Map<string, string>,
): string | undefined {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!v) return undefined;
  return slaByName.get(v);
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

    // Perfis de SLA são cadastro do usuário (por espaço) — busca uma vez só,
    // fora do loop de linhas, em vez de uma query por linha.
    const slaProfiles = await listSlaProfiles();
    const slaByName = new Map(
      slaProfiles.map((s) => [s.name.toLowerCase(), s.id]),
    );

    const valid: ReturnType<typeof createServiceSchema.parse>[] = [];
    const rowErrors: string[] = [];

    rows.forEach((row, i) => {
      const line = i + 2; // +1 cabeçalho, +1 índice 1-based
      const name = String(pick(row, "nome") ?? "").trim();
      if (!name) return; // linha em branco — ignora

      // "natureza" é a coluna atual; "tipo" continua aceita por
      // compatibilidade com planilhas antigas — natureza tem prioridade
      // quando as duas vêm preenchidas.
      const legacyType = resolveEnum(
        pick(row, "tipo"),
        TYPE_CODES,
        TYPE_BY_LABEL,
      );
      const nature =
        resolveEnum(pick(row, "natureza"), NATURE_CODES, NATURE_BY_LABEL) ??
        (legacyType ? TYPE_TO_NATURE[legacyType] : undefined);
      const raw = {
        name,
        categoryId: resolveCategory(pick(row, "categoria")),
        nature,
        recurrence: resolveEnum(
          pick(row, "recorrencia"),
          RECURRENCE_CODES,
          RECURRENCE_BY_LABEL,
        ),
        technicalAreaId: resolveArea(pick(row, "area_tecnica")),
        complexityId: resolveComplexity(pick(row, "complexidade")),
        slaId: resolveSla(pick(row, "sla"), slaByName),
        billingType: resolveEnum(
          pick(row, "tipo_cobranca"),
          BILLING_TYPES,
          BILLING_BY_LABEL,
        ),
        defaultHours: pick(row, "horas_estimadas"),
        directCosts: pick(row, "custos_diretos"),
        standardDeliveryDays: pick(row, "prazo_padrao_dias"),
        minimumDeliveryDays: pick(row, "prazo_minimo_dias"),
        includedRevisions: pick(row, "alteracoes_incluidas"),
        marketMinPrice: pick(row, "preco_mercado_minimo"),
        marketAvgPrice: pick(row, "preco_mercado_medio"),
        marketMaxPrice: pick(row, "preco_mercado_maximo"),
        minPrice: pick(row, "preco_minimo"),
        idealPrice: pick(row, "preco_ideal"),
        premiumPrice: pick(row, "preco_premium"),
        description: pick(row, "descricao"),
        commercialDescription: pick(row, "descricao_comercial"),
        internalDescription: pick(row, "descricao_interna"),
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
