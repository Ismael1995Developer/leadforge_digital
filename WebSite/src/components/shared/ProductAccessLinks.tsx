import { LogIn } from "lucide-react";

/**
 * "Entrar" (e, quando houver caminho de cadastro, "Criar conta") para as
 * landings dos SaaS. Link simples: a tela de login é do app, não do site.
 */
export function ProductAccessLinks({
  entrarHref,
  criarContaHref,
}: {
  entrarHref: string | null;
  criarContaHref?: string | null;
}) {
  if (!entrarHref && !criarContaHref) return null;
  const cls =
    "inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-6 py-3.5 whitespace-nowrap text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none";
  return (
    <>
      {criarContaHref ? (
        <a href={criarContaHref} className={cls}>
          Criar conta
        </a>
      ) : null}
      {entrarHref ? (
        <a href={entrarHref} className={cls}>
          <LogIn aria-hidden="true" className="h-5 w-5" />
          Entrar
        </a>
      ) : null}
    </>
  );
}
