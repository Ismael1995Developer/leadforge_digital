/**
 * Controle do popup de newsletter: aparece UMA vez por navegador e some por
 * 365 dias. Regras puras (sem React) para testar à parte.
 *
 * O registro é gravado quando o popup é EXIBIDO, não quando o visitante se
 * inscreve: fechar, recarregar a página ou ignorar também contam como "já
 * viu". Se o navegador não deixa gravar (modo privado restrito, storage
 * bloqueado), o popup NÃO aparece — sem como lembrar, ele repetiria a cada
 * visita.
 */

export const NEWSLETTER_POPUP_KEY = "lf_newsletter_popup";
export const NEWSLETTER_POPUP_TTL_MS = 365 * 24 * 60 * 60 * 1000;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** Já exibido há menos de 365 dias? Valor ilegível conta como "não exibido". */
export function newsletterPopupSeenRecently(
  raw: string | null,
  now: number,
): boolean {
  if (!raw) return false;
  const shownAt = Number(raw);
  if (!Number.isFinite(shownAt) || shownAt > now) return false;
  return now - shownAt < NEWSLETTER_POPUP_TTL_MS;
}

/**
 * Decide e REGISTRA a exibição numa só chamada: devolve `true` uma única vez
 * por janela de 365 dias. Qualquer falha de storage devolve `false`.
 */
export function claimNewsletterPopup(
  storage: StorageLike | null,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    if (newsletterPopupSeenRecently(storage.getItem(NEWSLETTER_POPUP_KEY), now))
      return false;
    storage.setItem(NEWSLETTER_POPUP_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}
