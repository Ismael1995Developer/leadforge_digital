/**
 * Feature-074.3 — textos do teste do LegisPro. Módulo PURO (a tela importa).
 */

const SP = "America/Sao_Paulo";

/**
 * Fim do teste em data e hora de Brasília: "23/12/2026 às 10:00". `null` para
 * valor ausente ou inválido (a tela não inventa data).
 */
export function formatTrialEnd(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const day = new Intl.DateTimeFormat("pt-BR", {
    timeZone: SP,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
  const time = new Intl.DateTimeFormat("pt-BR", {
    timeZone: SP,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${day} às ${time}`;
}

/** Link da landing para ver o exemplo de publicação sem cadastro. */
export const LEGISPRO_EXAMPLE_URL =
  "https://legispro.leadforgedigital.com.br/#exemplo";
/** Link da landing com os planos (Assinar continua sempre disponível). */
export const LEGISPRO_PLANS_URL =
  "https://legispro.leadforgedigital.com.br/#planos";
