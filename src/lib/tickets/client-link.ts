/**
 * Vínculo do chamado com o Client — regras puras, sem Prisma.
 *
 * O portal deixa qualquer pessoa abrir chamado: o solicitante da OS muitas
 * vezes não é o e-mail cadastrado do cliente, e o chamado nasce sem Client.
 * Sem Client, as horas dele nunca entram no fechamento mensal
 * (`faturamento-horas/collect.ts` descarta como NO_CLIENT). Por isso a
 * triagem — e, depois dela, o card do chamado — deixa o administrador
 * escolher o Client, em qualquer espaço que tenha carteira de clientes.
 *
 * A sugestão é só pré-seleção na tela: quem grava é sempre o servidor, que
 * revalida o Client por tenant + espaço + status ATIVO.
 */

/** Um Client que a tela oferece para o vínculo. */
export interface TicketClientOption {
  id: string;
  companyName: string;
  /** `false` só para o Client já vinculado que deixou de estar ATIVO. */
  active: boolean;
}

/** O que a tela precisa para mostrar o vínculo e o seletor. */
export interface TicketClientLinkDTO {
  /** O espaço tem carteira de clientes (`showClients`). Sem ela, nada a vincular. */
  enabled: boolean;
  currentClientId: string | null;
  /** Pré-seleção: o vínculo atual ou, sem ele, o único Client ativo. */
  suggestedClientId: string | null;
  options: TicketClientOption[];
  /** Motivo pelo qual o vínculo atual não pode mais mudar, ou `null`. */
  lockedReason: string | null;
}

/**
 * Pré-seleção do seletor. O vínculo que já existe vence (veio do e-mail
 * cadastrado ou da regra do espaço dedicado). Sem vínculo, sugere o Client
 * apenas quando há EXATAMENTE UM ativo — mesma regra de
 * `resolveDedicatedClientId`: dois ou mais é ambíguo e a tela começa vazia,
 * nunca no "primeiro da lista".
 */
export function suggestTicketClientId(
  currentClientId: string | null,
  activeClientIds: readonly string[],
): string | null {
  if (currentClientId) return currentClientId;
  return activeClientIds.length === 1 ? activeClientIds[0] : null;
}

/**
 * Horas do chamado já apuradas num fechamento ativo (rascunho, finalizado ou
 * faturado) pertencem ao Client daquele fechamento. Trocar o Client depois
 * moveria horas já cobradas para outra empresa.
 */
export const CLIENT_LINK_LOCKED_MESSAGE =
  "As horas deste chamado já entraram em um fechamento mensal do cliente atual. Para trocar o cliente, cancele esse fechamento primeiro.";

/** Título da trilha para uma mudança de vínculo. */
export function clientLinkEventTitle(
  fromClientId: string | null,
  toClientId: string | null,
): string {
  if (!toClientId) return "Cliente desvinculado";
  return fromClientId ? "Cliente alterado" : "Cliente vinculado";
}
