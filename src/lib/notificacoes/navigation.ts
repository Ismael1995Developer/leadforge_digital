/**
 * Navegação a partir de uma notificação.
 *
 * Existe só como uma costura: `window.location` é não-configurável no jsdom, e
 * sem um ponto que se possa substituir, nenhum teste consegue afirmar PARA
 * ONDE um clique leva — e é exatamente o que importa (o destino é sempre uma
 * rota fixa do painel, nunca uma URL vinda do backend).
 */

/** Vai para um caminho do próprio painel. Nunca lança. */
export function navigateTo(href: string): void {
  try {
    window.location.assign(href);
  } catch {
    // Ambiente restrito: o clique já marcou como lida; o usuário ainda pode
    // abrir a OS pela lista de chamados.
  }
}
