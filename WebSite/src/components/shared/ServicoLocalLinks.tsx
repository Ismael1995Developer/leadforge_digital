import Link from "next/link";
import {
  SERVICOS_LOCAIS,
  paginasDoServico,
  pathServicoLocal,
  type ServicoLocalId,
} from "@website/content/litoral-norte";

/**
 * Seção do hub de um serviço que lista as páginas dele por localidade do
 * Litoral Norte — o hub linka todos os spokes, e cada spoke linka de volta.
 * Sem página publicada para o serviço, não renderiza nada.
 */
export function ServicoLocalLinks({
  servico,
  className = "",
}: {
  servico: ServicoLocalId;
  className?: string;
}) {
  const paginas = paginasDoServico(servico);
  if (paginas.length === 0) return null;
  const { hub, nomeCurto } = SERVICOS_LOCAIS[servico];
  const id = `litoral-norte-${servico}`;

  return (
    <section aria-labelledby={id} className={className}>
      <h2
        id={id}
        className="mb-2 text-xl font-bold text-zinc-900 dark:text-white"
      >
        {hub.titulo}
      </h2>
      <p className="mb-4 max-w-3xl text-zinc-600 dark:text-zinc-400">
        {hub.texto}
      </p>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-navy-600 dark:text-cyan-400">
        {paginas.map((p) => (
          <li key={p.localidade.slug}>
            <Link
              href={pathServicoLocal(p)}
              className="underline-offset-2 hover:underline"
            >
              {nomeCurto} em {p.localidade.rotulo}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
