/**
 * Identidade da ferramenta "Repasse Bolten" (PR 4D.2).
 *
 * O custo REAL da Bolten é UMA conta a pagar por competência, ligada a esta
 * `Tool`. Fica num arquivo-folha (sem Prisma) para o módulo Ferramentas poder
 * reconhecê-la sem importar o repositório da apuração.
 */

export const BOLTEN_REPASSE_TOOL_NAME = "Repasse Bolten";
export const BOLTEN_REPASSE_CATEGORY = "Repasse Bolten";

/** O cadastro compara por nome, sem diferenciar maiúsculas e espaços nas pontas. */
export function isBoltenRepasseToolName(
  name: string | null | undefined,
): boolean {
  return (
    (name ?? "").trim().toLocaleLowerCase("pt-BR") ===
    BOLTEN_REPASSE_TOOL_NAME.toLocaleLowerCase("pt-BR")
  );
}
