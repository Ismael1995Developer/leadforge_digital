import { faqSchema, type PerguntaFrequente } from "@backend/lib/site";

interface FaqSectionProps {
  perguntas: readonly PerguntaFrequente[];
  titulo?: string;
  /** id da âncora, para links internos apontarem direto pra seção. */
  id?: string;
}

/**
 * Perguntas frequentes com resposta sempre visível no HTML + FAQPage JSON-LD.
 *
 * Diferente do acordeão da home, as respostas não ficam atrás de estado de
 * React: mecanismos de resposta (e o rastreador do Google) leem o texto
 * direto do HTML renderizado no servidor, sem depender de JS no cliente.
 * Cada resposta é escrita para fazer sentido isolada — é assim que ela pode
 * ser citada como resposta a uma pergunta.
 */
export function FaqSection({
  perguntas,
  titulo = "Perguntas frequentes",
  id = "faq",
}: FaqSectionProps) {
  if (perguntas.length === 0) return null;

  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className="space-y-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(faqSchema(perguntas)),
        }}
      />
      <h2
        id={`${id}-titulo`}
        className="text-2xl font-bold text-zinc-900 dark:text-white"
      >
        {titulo}
      </h2>
      <dl className="space-y-6">
        {perguntas.map((item) => (
          <div
            key={item.pergunta}
            className="rounded-xl border border-zinc-200 p-6 dark:border-zinc-800"
          >
            <dt className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
              {item.pergunta}
            </dt>
            <dd className="leading-relaxed text-zinc-600 dark:text-zinc-400">
              {item.resposta}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
