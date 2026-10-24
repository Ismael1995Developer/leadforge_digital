/**
 * Convenção do título da Task gerada por um chamado — um lugar só.
 *
 * O título gravado é `[TICKET MF-0001] Assunto`. Quem cria usa
 * `ticketTaskTitle`; quem exibe no Kanban usa `stripTicketTaskPrefix`, porque
 * lá o código já aparece no badge "CHAMADO" e repetir vira ruído.
 *
 * Módulo PURO de propósito (sem Prisma, sem I/O): o card do Kanban é um
 * componente client e não pode importar `tickets/repository.ts`, que puxa o
 * Prisma junto. Deixar a string de formato nos dois lados seria pior — na
 * primeira mudança de formato, o card pararia de limpar o prefixo em silêncio.
 */

/** Título padrão da Task de um chamado: "[TICKET MF-0001] Assunto". */
export function ticketTaskTitle(ticket: {
  code: string;
  subject: string | null;
}): string {
  return `[TICKET ${ticket.code}] ${ticket.subject ?? "Chamado"}`;
}

/**
 * Remove o prefixo `[TICKET <code>] ` do título, para exibição ao lado do
 * badge. Só remove quando o código BATE com o da própria task — um título
 * digitado à mão que por acaso comece com colchetes fica intacto.
 *
 * Tasks antigas (criadas antes desta convenção) e títulos já sem prefixo
 * passam direto: a função devolve o que recebeu, nunca string vazia.
 */
export function stripTicketTaskPrefix(
  title: string,
  code: string | null | undefined,
): string {
  if (!code) return title;
  const prefix = `[TICKET ${code}]`;
  if (!title.startsWith(prefix)) return title;
  const rest = title.slice(prefix.length).trim();
  return rest || title;
}
