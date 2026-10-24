/**
 * Regras da revogação de sessão — PURAS, para poderem ser testadas fora do
 * runtime do NextAuth (onde o callback `jwt` vive).
 *
 * O modelo é JWT: o cookie assinado É a sessão, não existe linha no banco
 * para apagar. Então revogar é mover um marco no usuário
 * (`User.sessionsValidFrom`) e recusar, na validação, todo token emitido
 * antes dele. Quem chama é `Front_End/src/auth.ts`.
 *
 * O prazo da sessão curta ("Permanecer conectado" desmarcado) também mora
 * aqui; quem chama é `Front_End/src/auth.config.ts`, que roda inclusive no middleware.
 */

export interface TokenFacts {
  /** `iat` do JWT, em SEGUNDOS (padrão do JWT, não milissegundos). */
  issuedAtSeconds: number | undefined;
  /** Marco de revogação do usuário, ou `null` se nunca revogou. */
  sessionsValidFrom: Date | null | undefined;
  /** Acesso do usuário continua ligado. */
  active: boolean;
}

/**
 * `true` quando este token não vale mais.
 *
 * Token sem `iat` é tratado como inválido quando existe marco: sem saber
 * quando foi emitido, não dá para afirmar que é posterior à revogação — e no
 * escuro a decisão segura é derrubar, não deixar passar.
 */
export function tokenRevoked(facts: TokenFacts): boolean {
  if (!facts.active) return true;
  if (!facts.sessionsValidFrom) return false;
  if (facts.issuedAtSeconds === undefined) return true;
  return facts.issuedAtSeconds * 1000 < facts.sessionsValidFrom.getTime();
}

/**
 * Prazo da sessão de quem DESMARCA "Permanecer conectado" no login.
 *
 * Marcado (o padrão), vale a sessão longa do NextAuth: 30 dias, renovada com
 * o uso. Desmarcado, o prazo é fixo a partir do login e não se renova — o
 * computador compartilhado não fica aberto até o mês seguinte. O prazo mora
 * no próprio token (`sessionExpiresAt`), não no cookie: cookie "de sessão do
 * navegador" sobrevive à restauração de abas do Chrome/Edge, então não
 * garante nada.
 */
export const SHORT_SESSION_HOURS = 12;
export const SHORT_SESSION_MS = SHORT_SESSION_HOURS * 60 * 60 * 1000;

/** Prazo fixo da sessão curta, ou `undefined` para a sessão longa padrão. */
export function shortSessionExpiry(
  stayConnected: boolean,
  nowMs: number,
): number | undefined {
  return stayConnected ? undefined : nowMs + SHORT_SESSION_MS;
}

/**
 * `true` quando a sessão curta venceu. Token sem prazo — sessão longa, ou
 * emitido antes desta regra existir — nunca vence por aqui.
 */
export function shortSessionExpired(
  expiresAtMs: number | undefined,
  nowMs: number,
): boolean {
  return typeof expiresAtMs === "number" && nowMs >= expiresAtMs;
}

/**
 * `true` quando já passou tempo bastante para conferir o marco no banco de
 * novo. É o que evita uma query por requisição: entre as conferências, o
 * token vale pelo que foi decidido da última vez.
 */
export function shouldRecheck(
  checkedAtMs: number | undefined,
  nowMs: number,
  cacheMs: number,
): boolean {
  if (!checkedAtMs) return true;
  // Relógio para trás (ou token adulterado com data futura) não pode render
  // cache eterno: qualquer diferença fora da janela força nova conferência.
  return nowMs - checkedAtMs >= cacheMs || checkedAtMs > nowMs;
}
