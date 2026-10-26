/**
 * Importação em massa de clientes (CSV / Excel / XML) + modelo baixável.
 *
 * Duplicidade: se CNPJ/CPF, telefone (WhatsApp ou phone) ou e-mail já
 * existir no espaço, a linha é pulada — não atualiza o cadastro existente.
 * Mesma regra entre linhas da mesma planilha (2ª ocorrência também pula).
 */

import * as XLSX from "xlsx";
import { BadRequestError } from "@backend/lib/api";
import { maskCpfCnpj, maskPhone } from "@backend/lib/shared/masks";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";
import type { ClientCreateInput } from "./validation";

export const CLIENT_IMPORT_TEMPLATE_FILENAME = "modelo-clientes.csv";

export const CLIENT_IMPORT_TEMPLATE_HEADERS = [
  "Nome",
  "Contato",
  "WhatsApp",
  "Email",
  "TipoPessoa",
  "CpfCnpj",
  "Segmento",
  "Website",
  "Instagram",
  "CEP",
  "Rua",
  "Numero",
  "Complemento",
  "Bairro",
  "Cidade",
  "UF",
  "Observacoes",
];

export const CLIENT_IMPORT_TEMPLATE = `\uFEFF${CLIENT_IMPORT_TEMPLATE_HEADERS.join(
  ";",
)}
Empresa Exemplo LTDA;Maria Silva;(11) 98765-4321;maria@exemplo.com.br;PJ;04.252.011/0001-10;Marketing;https://exemplo.com.br;@exemplo;01310-100;Av. Paulista;1000;Sala 10;Bela Vista;Sao Paulo;SP;Cliente importado pelo modelo
`;

export interface ClientImportRow {
  line: number;
  data: ClientCreateInput;
}

export interface ClientImportResult {
  parsed: number;
  created: number;
  skipped: number;
  errors: string[];
}

function stripBom(value: string): string {
  return value.replace(/^\uFEFF/, "");
}

function normalizeHeader(value: string): string {
  return stripBom(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function clean(value: unknown): string | undefined {
  if (value == null) return undefined;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : undefined;
}

function readCell(
  row: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = clean(row[key]);
    if (value) return value;
  }
  return undefined;
}

function personTypeFrom(raw: string | undefined): "PF" | "PJ" | undefined {
  if (!raw) return undefined;
  const key = normalizeHeader(raw);
  if (key === "pf" || key === "fisica" || key === "pessoa fisica") return "PF";
  if (key === "pj" || key === "juridica" || key === "pessoa juridica")
    return "PJ";
  return undefined;
}

function rowToInput(
  row: Record<string, unknown>,
): ClientCreateInput | undefined {
  const companyName = readCell(row, [
    "nome",
    "razao social",
    "company name",
    "empresa",
    "cliente",
    "nome fantasia",
  ]);
  if (!companyName) return undefined;

  const personType = personTypeFrom(
    readCell(row, ["tipopessoa", "tipo pessoa", "tipo", "person type"]),
  );
  const cpfCnpjRaw = readCell(row, [
    "cpfcnpj",
    "cpf cnpj",
    "cnpj",
    "cpf",
    "documento",
  ]);
  const whatsappRaw = readCell(row, [
    "whatsapp",
    "telefone",
    "celular",
    "phone",
    "fone",
    "tel",
  ]);

  const cpfCnpj = cpfCnpjRaw ? maskCpfCnpj(cpfCnpjRaw, personType) : undefined;
  const whatsapp = whatsappRaw ? maskPhone(whatsappRaw) : undefined;

  return {
    companyName,
    contactName: readCell(row, ["contato", "responsavel", "contact name"]),
    whatsapp,
    email: readCell(row, ["email", "e mail", "e-mail"])?.toLowerCase(),
    personType,
    cpfCnpj,
    segment: readCell(row, ["segmento", "segment", "nicho"]),
    website: readCell(row, ["website", "site", "url"]),
    instagram: readCell(row, ["instagram"]),
    facebook: readCell(row, ["facebook"]),
    linkedin: readCell(row, ["linkedin"]),
    zipCode: readCell(row, ["cep", "zipcode", "zip code"]),
    streetName: readCell(row, ["rua", "logradouro", "endereco", "street"]),
    streetNumber: readCell(row, ["numero", "number", "n"]),
    complement: readCell(row, ["complemento", "complement"]),
    neighborhood: readCell(row, ["bairro", "neighborhood"]),
    city: readCell(row, ["cidade", "city"]),
    state: readCell(row, ["uf", "estado", "state"])?.toUpperCase(),
    notes: readCell(row, ["observacoes", "observacao", "notas", "notes"]),
  };
}

function sheetRowsToImportRows(
  records: Record<string, unknown>[],
): ClientImportRow[] {
  const rows: ClientImportRow[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const normalized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(records[i] ?? {})) {
      normalized[normalizeHeader(key)] = value;
    }
    const data = rowToInput(normalized);
    if (!data) continue;
    rows.push({ line: i + 2, data }); // +2: cabeçalho = linha 1
  }
  return rows;
}

/** XML simples: `<clientes><cliente><Nome>...</Nome></cliente></clientes>`. */
function parseSimpleClientXml(text: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const clientBlocks = text.match(/<cliente\b[^>]*>[\s\S]*?<\/cliente>/gi);
  if (!clientBlocks?.length) return records;

  for (const block of clientBlocks) {
    const inner = block
      .replace(/^<cliente\b[^>]*>/i, "")
      .replace(/<\/cliente>$/i, "");
    const record: Record<string, unknown> = {};
    const tagRe = /<([A-Za-z][\w-]*)>([\s\S]*?)<\/\1>/g;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(inner)) !== null) {
      const tag = normalizeHeader(match[1]);
      const value = match[2]
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (value) record[tag] = value;
    }
    if (Object.keys(record).length) records.push(record);
  }
  return records;
}

/**
 * Sinais de identidade usados na importação (pula a linha se qualquer um
 * já existir). Telefone cobre WhatsApp e o campo `phone` legado.
 */
export function clientImportIdentityKeys(data: ClientCreateInput): {
  docDigits: string | null;
  email: string | null;
  phoneDigits: string | null;
} {
  const docDigits = (data.cpfCnpj ?? "").replace(/\D/g, "") || null;
  if (docDigits && !isValidCpfCnpj(docDigits, data.personType)) {
    // Validação fina fica no Zod da rota; aqui só monta chave se dígitos ok.
  }
  const email = (data.email ?? "").trim().toLowerCase() || null;
  const phoneDigits = (data.whatsapp ?? "").replace(/\D/g, "") || null;
  return { docDigits, email, phoneDigits };
}

export function parseClientImportBuffer(
  buffer: Buffer,
  filename: string,
): ClientImportRow[] {
  if (!buffer.length) throw new BadRequestError("Arquivo vazio.");

  let working = buffer;
  if (working[0] === 0xef && working[1] === 0xbb && working[2] === 0xbf) {
    working = working.subarray(3);
  }

  const name = filename.toLowerCase();
  const isXml = name.endsWith(".xml");

  if (isXml) {
    const text = working.toString("utf8");
    const simple = parseSimpleClientXml(text);
    if (simple.length > 0) {
      const rows = sheetRowsToImportRows(simple);
      if (rows.length === 0) {
        throw new BadRequestError(
          "Nenhum cliente válido no XML. Inclua ao menos o campo Nome.",
        );
      }
      return rows;
    }
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(working, {
      type: "buffer",
      codepage: 65001,
      raw: false,
    });
  } catch {
    throw new BadRequestError(
      "Não foi possível ler o arquivo. Use CSV, Excel (.xlsx) ou XML no formato do modelo.",
    );
  }

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new BadRequestError("Planilha vazia.");

  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: false,
  });
  const rows = sheetRowsToImportRows(records);
  if (rows.length === 0) {
    throw new BadRequestError(
      "Nenhum cliente válido. A planilha precisa de cabeçalho e ao menos uma linha com Nome.",
    );
  }
  return rows;
}
