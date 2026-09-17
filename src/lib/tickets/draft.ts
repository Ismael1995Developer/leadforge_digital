/**
 * Rascunho automático do formulário público.
 *
 * Quem abre um ticket muitas vezes está no meio de um problema: fecha a aba
 * para testar algo, o navegador cai, o celular trava. Perder o texto já
 * escrito faz a pessoa desistir de abrir.
 *
 * Desenho, e o que ele deliberadamente NÃO faz:
 *
 * - **`localStorage`, não servidor.** Rascunho é dado pessoal ainda não
 *   enviado; guardá-lo no nosso banco criaria um depósito de texto que
 *   ninguém consentiu em nos dar. Fica na máquina de quem escreveu.
 * - **TTL curto (24h).** Passado disso, o rascunho é lixo: o problema já foi
 *   resolvido de outro jeito ou o ticket foi aberto. Expirar sozinho evita
 *   um formulário se auto-preenchendo com dado de semanas atrás.
 * - **Sem anexo.** `File` não serializa, e guardar bytes de um vídeo no
 *   `localStorage` estouraria a cota. O texto volta; os arquivos a pessoa
 *   escolhe de novo.
 * - **Apagado no envio.** Assim que o ticket nasce, o rascunho some — não
 *   fica uma cópia do que foi enviado dentro do navegador.
 *
 * Todo acesso é protegido: `localStorage` lança em aba anônima com cookies
 * bloqueados, e um formulário que quebra por causa do rascunho seria pior
 * que não ter rascunho nenhum.
 */

const PREFIX = "lf:ticket-draft:";

/** 24 horas. Ver docstring — depois disso o rascunho é lixo, não ajuda. */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

interface Envelope<T> {
  savedAt: number;
  data: T;
}

function key(space: string): string {
  return `${PREFIX}${space}`;
}

/** Guarda o rascunho. Silencioso: nunca quebra o formulário. */
export function saveDraft<T>(space: string, data: T): void {
  try {
    const envelope: Envelope<T> = { savedAt: Date.now(), data };
    window.localStorage.setItem(key(space), JSON.stringify(envelope));
  } catch {
    // Aba anônima, cota cheia, storage bloqueado. Sem rascunho é degradação
    // aceitável; um erro aqui não pode impedir a abertura do ticket.
  }
}

/**
 * Recupera o rascunho, se houver e ainda valer.
 *
 * Um rascunho vencido é APAGADO ao ser lido, não só ignorado: deixá-lo ali
 * manteria texto pessoal no navegador por tempo indefinido.
 */
export function loadDraft<T>(space: string): T | null {
  try {
    const cru = window.localStorage.getItem(key(space));
    if (!cru) return null;
    const envelope = JSON.parse(cru) as Envelope<T>;
    if (
      !envelope ||
      typeof envelope.savedAt !== "number" ||
      Date.now() - envelope.savedAt > DRAFT_TTL_MS
    ) {
      clearDraft(space);
      return null;
    }
    return envelope.data;
  } catch {
    // JSON corrompido por uma versão anterior do formulário: descarta.
    clearDraft(space);
    return null;
  }
}

/** Apaga. Chamado no envio bem-sucedido e ao descartar o rascunho. */
export function clearDraft(space: string): void {
  try {
    window.localStorage.removeItem(key(space));
  } catch {
    // Mesmo motivo de `saveDraft`.
  }
}

/** Há quanto tempo o rascunho foi guardado, para a tela dizer. */
export function draftAgeLabel(
  savedAt: number,
  now: number = Date.now(),
): string {
  const minutos = Math.floor((now - savedAt) / 60000);
  if (minutos < 1) return "agora";
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  return `há ${horas}h`;
}
