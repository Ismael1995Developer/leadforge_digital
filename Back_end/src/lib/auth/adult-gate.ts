/**
 * Portão de maioridade do painel (Feature-049, ECA Digital). Módulo PURO:
 * roda no middleware (runtime edge, sem Prisma) e nos testes.
 *
 * Conta de pessoa sem declaração de maioridade (as anteriores à regra) entra
 * normalmente, mas só usa o painel depois de completar data de nascimento e
 * declaração numa tela única. Páginas autenticadas redirecionam para ela; as
 * APIs respondem 403. Site público, login e as rotas de autenticação seguem
 * livres. Conta de IA não entra pelo login e nunca fica pendente.
 */

export const ADULT_COMPLETION_PATH = "/conta/completar-cadastro";

export const ADULT_PENDING_API_MESSAGE =
  "Complete seu cadastro (data de nascimento e declaração de maioridade) para continuar.";

/** Pessoa sem declaração gravada. IA (sem login) nunca fica pendente. */
export function adultDeclarationPending(user: {
  kind?: string | null;
  adultDeclaredAt?: Date | null;
}): boolean {
  return (user.kind ?? "HUMAN") === "HUMAN" && !user.adultDeclaredAt;
}

/** Áreas autenticadas do app (páginas). */
const GATED_PAGES = [
  "/dashboard",
  "/flow",
  "/hub",
  "/cadastro/painel",
  "/conta",
];

/** APIs que a pessoa pendente ainda pode chamar (sessão, sair, completar). */
const OPEN_APIS = ["/api/auth", "/api/public", "/api/turnstile"];

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export type AdultGateDecision =
  | { kind: "pass" }
  | { kind: "redirect"; to: string }
  | { kind: "forbid" };

export function adultGate(
  pending: boolean,
  pathname: string,
  search = "",
): AdultGateDecision {
  if (!pending) return { kind: "pass" };
  if (pathname === ADULT_COMPLETION_PATH) return { kind: "pass" };
  if (under(pathname, "/api")) {
    return OPEN_APIS.some((p) => under(pathname, p))
      ? { kind: "pass" }
      : { kind: "forbid" };
  }
  if (GATED_PAGES.some((p) => under(pathname, p))) {
    const next = encodeURIComponent(`${pathname}${search}`);
    return { kind: "redirect", to: `${ADULT_COMPLETION_PATH}?next=${next}` };
  }
  return { kind: "pass" };
}

/** Destino depois de completar: só caminho interno; o resto vira o painel. */
export function safeAdultNext(next: string | null | undefined): string {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\") ||
    under(next.split("?")[0] ?? "", ADULT_COMPLETION_PATH)
  ) {
    return "/dashboard";
  }
  return next;
}
