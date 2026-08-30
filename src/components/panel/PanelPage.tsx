/**
 * Espaçamento externo padrão de página do painel — a única margem estrutural
 * entre o `<main>` do PanelShell (já full-viewport: `flex-1 overflow-auto`,
 * sem padding próprio) e o conteúdo de cada tela. Substitui o padrão
 * `p-4 sm:p-6 lg:p-8` (16/24/32px) que a maioria das páginas repetia —
 * 24-32px de margem estrutural sem justificativa, tirando área útil do
 * workspace. `p-1` (4px) é o mesmo valor já adotado em TarefasBoard.
 *
 * Não é um design system novo: só nomeia um padrão já duplicado em ~25
 * arquivos. Padding INTERNO de cards/tabelas/inputs/forms/modais continua
 * decisão de cada componente — isto aqui cuida só do espaço entre o main e
 * a primeira linha da página. Sem "use client": sem hooks, funciona tanto em
 * Server quanto Client Components.
 */
export function PanelPage({
  className = "",
  children,
}: {
  /** Classes extras (ex.: `space-y-10` do Dashboard) — aditivas ao padding. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className ? `p-1 ${className}` : "p-1"}>{children}</div>
  );
}
