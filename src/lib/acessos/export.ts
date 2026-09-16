/**
 * Exportação do Cofre de Acessos — regras PURAS.
 *
 * Este arquivo decide O QUE sai na planilha e COMO o texto é neutralizado.
 * Cifrar o arquivo e autorizar quem exporta são responsabilidades de quem
 * chama (`export-file.ts` e a rota) — aqui não há banco, chave nem I/O.
 *
 * Duas defesas vivem aqui:
 *
 * 1. **Injeção de fórmula.** Uma célula que começa com `=`, `+`, `-` ou `@`
 *    é executada ao abrir a planilha. Como plataforma, login e observações
 *    são texto livre digitado por usuário, todo valor sai neutralizado.
 * 2. **Colunas fixas.** A planilha monta só os campos autorizados, um por
 *    um. Não existe caminho em que um campo novo do modelo (ou um segredo de
 *    infraestrutura) apareça por acidente num spread.
 */

import { randomBytes } from "crypto";

/** Colunas da planilha, na ordem. Lista fechada de propósito. */
export const EXPORT_COLUMNS = [
  "Plataforma",
  "Cliente",
  "Login",
  "Senha",
  "URL",
  "Situação",
  "Observações",
] as const;

/** As mesmas colunas, sem a senha. */
export const EXPORT_COLUMNS_NO_SECRET = EXPORT_COLUMNS.filter(
  (c) => c !== "Senha",
);

export const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendente",
  REQUESTED: "Solicitado",
  RECEIVED: "Recebido",
  ACTIVE: "Ativo",
  REVOKED: "Revogado",
};

/**
 * Caracteres que fazem o Excel tratar a célula como fórmula. A tabulação e o
 * retorno de carro entram porque também iniciam conteúdo executável quando o
 * arquivo é reaberto como CSV.
 */
const PERIGOSOS = ["=", "+", "-", "@", "\t", "\r"];

/**
 * Neutraliza uma célula de texto.
 *
 * Prefixa aspa simples quando o valor começa com caractere perigoso: o Excel
 * mostra o texto original e não executa nada. Preserva acento, emoji e
 * qualquer caractere especial — o objetivo é impedir execução, não higienizar
 * conteúdo legítimo.
 */
export function safeCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const texto = String(value);
  if (texto.length === 0) return "";
  return PERIGOSOS.includes(texto[0]) ? `'${texto}` : texto;
}

export interface AccessRowInput {
  platform: string;
  clientName: string | null;
  identifier: string | null;
  /** Já decifrada por quem chamou. `null` quando a exportação é sem senhas. */
  password?: string | null;
  url: string | null;
  status: string;
  notes: string | null;
}

export interface BuildSheetOptions {
  includeSecrets: boolean;
}

/**
 * Matriz da planilha: cabeçalho + linhas, tudo neutralizado.
 *
 * Sem `includeSecrets`, a coluna Senha não é escondida — ela **não existe**.
 * Coluna oculta continuaria no arquivo e seria lida por qualquer um.
 */
export function buildSheet(
  rows: readonly AccessRowInput[],
  options: BuildSheetOptions,
): string[][] {
  const colunas = options.includeSecrets
    ? [...EXPORT_COLUMNS]
    : [...EXPORT_COLUMNS_NO_SECRET];

  const corpo = rows.map((r) => {
    const celulas: string[] = [
      safeCell(r.platform),
      safeCell(r.clientName),
      safeCell(r.identifier),
    ];
    if (options.includeSecrets) celulas.push(safeCell(r.password));
    celulas.push(
      safeCell(r.url),
      safeCell(STATUS_LABELS[r.status] ?? r.status),
      safeCell(r.notes),
    );
    return celulas;
  });

  return [colunas, ...corpo];
}

/**
 * Alfabeto sem caracteres ambíguos (0/O, 1/l/I): a senha vai ser lida em voz
 * alta ou copiada à mão para outro canal, e um erro de leitura vira arquivo
 * que não abre.
 */
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Senha do ARQUIVO, sorteada na hora da exportação.
 *
 * Nunca é gravada, nem no banco nem em log: aparece uma única vez na resposta
 * da exportação, para quem exportou copiar. Perdeu, exporta de novo — é mais
 * seguro do que guardar.
 *
 * 20 caracteres num alfabeto de 32 dão 100 bits de entropia, bem acima do que
 * um ataque offline ao ZIP consegue percorrer.
 */
export function generateFilePassword(tamanho = 20): string {
  const bytes = randomBytes(tamanho);
  let saida = "";
  for (let i = 0; i < tamanho; i++) {
    saida += ALFABETO[bytes[i] % ALFABETO.length];
    // Grupos de 5 facilitam ditar a senha por telefone.
    if ((i + 1) % 5 === 0 && i < tamanho - 1) saida += "-";
  }
  return saida;
}

/** Nome do arquivo: sem dado de cliente, só escopo e data. */
export function exportFileName(
  escopo: string,
  agora: Date = new Date(),
): string {
  const dia = agora.toISOString().slice(0, 10);
  const limpo = escopo.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 24) || "cofre";
  return `cofre-${limpo}-${dia}`;
}
