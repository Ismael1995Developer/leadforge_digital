import type { AccessStatus } from "@prisma/client";
import { BadRequestError } from "@backend/lib/api";
import type { AccessCreateInput } from "./validation";

export const ACCESS_IMPORT_TEMPLATE_FILENAME = "modelo-acessos.csv";

export const ACCESS_IMPORT_TEMPLATE_HEADERS = [
  "Plataforma",
  "URL",
  "Usuario/Login",
  "Senha",
  "Situacao",
  "Quem tem acesso",
  "Observacoes",
];

export const ACCESS_IMPORT_TEMPLATE = `\uFEFF${ACCESS_IMPORT_TEMPLATE_HEADERS.join(
  ";",
)}
Portal MyFamily;https://exemplo.com/admin;usuario@myfamilybrasil.com;senha-aqui;Ativo;TI;Observacao opcional
Bling Recife;https://www.bling.com.br;financeiro@myfamilyrecife;senha-aqui;Ativo;Financeiro;Loja Recife
`;

export interface AccessImportRow {
  line: number;
  data: AccessCreateInput;
}

export interface AccessImportResult {
  parsed: number;
  created: number;
  updated: number;
  skipped: number;
  errors: string[];
}

const STATUS_MAP: Record<string, AccessStatus> = {
  ativo: "ACTIVE",
  active: "ACTIVE",
  pendente: "PENDING",
  pending: "PENDING",
  solicitado: "REQUESTED",
  requested: "REQUESTED",
  recebido: "RECEIVED",
  received: "RECEIVED",
  validar: "RECEIVED",
  revogado: "REVOKED",
  revoked: "REVOKED",
};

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

function clean(value: string | undefined): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : undefined;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === delimiter && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }
    current += char;
  }

  cells.push(current);
  return cells.map((cell) => cell.trim());
}

function detectDelimiter(header: string): string {
  const candidates = [";", ",", "\t"];
  return candidates.sort(
    (a, b) => header.split(b).length - header.split(a).length,
  )[0];
}

function statusFrom(value: string | undefined): AccessStatus {
  if (!value) return "ACTIVE";
  const key = normalizeHeader(value);
  return STATUS_MAP[key] ?? "ACTIVE";
}

function readCell(
  row: Record<string, string | undefined>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = clean(row[key]);
    if (value) return value;
  }
  return undefined;
}

export function parseAccessImportCsv(text: string): AccessImportRow[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n").filter((line) => line.trim());
  if (lines.length < 2) {
    throw new BadRequestError(
      "A planilha precisa ter cabecalho e ao menos uma linha.",
    );
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = parseDelimitedLine(lines[0], delimiter).map(normalizeHeader);
  const rows: AccessImportRow[] = [];

  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const cells = parseDelimitedLine(lines[lineIndex], delimiter);
    const row = headers.reduce<Record<string, string | undefined>>(
      (acc, header, index) => {
        acc[header] = cells[index];
        return acc;
      },
      {},
    );

    const platform = readCell(row, ["plataforma", "sistema", "conta"]);
    if (!platform) continue;

    rows.push({
      line: lineIndex + 1,
      data: {
        platform,
        url: readCell(row, ["url", "link"]),
        identifier: readCell(row, [
          "usuario login",
          "usuario",
          "login",
          "email",
          "e mail",
          "conta",
        ]),
        password: readCell(row, ["senha", "password"]),
        status: statusFrom(readCell(row, ["situacao", "status"])),
        holder: readCell(row, [
          "quem tem acesso",
          "responsavel",
          "holder",
          "perfil",
        ]),
        notes: readCell(row, ["observacoes", "observacao", "notas", "notes"]),
      },
    });
  }

  if (rows.length === 0) {
    throw new BadRequestError("Nenhum acesso valido encontrado na planilha.");
  }

  return rows;
}
