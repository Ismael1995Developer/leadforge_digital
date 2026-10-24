import Link from "next/link";
import { ArrowRight, MessageCircle, MapPin } from "lucide-react";
import HeaderHome from "../layout/HeaderHome";
import { Footer } from "../layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import { FaqSection } from "@website/components/shared/FaqSection";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Contact } from "../sections/Contact";
import { ProjecaoTrafego } from "@website/components/shared/ProjecaoTrafego";
import {
  EMPRESA,
  SERVICOS_COM_PAGINA,
  servicoComPagina,
  type Breadcrumb,
  type PerguntaFrequente,
} from "@backend/lib/site";
import {
  OUTRAS_FRENTES,
  type AplicacaoServico,
} from "@website/content/atendimento";

/**
 * Landing page regional (índice, estado ou cidade). Fica fora do menu do
 * site — chega-se a ela pela busca, por anúncio ou por link — e leva de volta
 * à home da LeadForge. Só monta peças que o site já usa: hero e cards iguais
 * aos de /servicos, Breadcrumbs e FaqSection (que já emitem o próprio
 * JSON-LD), CTA de WhatsApp rastreado, o simulador de projeção e o formulário
 * de contato. O conteúdo vem de `WebSite/src/content/atendimento/`.
 */

export interface LocalidadeLink {
  nome: string;
  path: string;
  descricao?: string;
}

export interface AtendimentoRegionalTemplateProps {
  trilha: readonly Breadcrumb[];
  badge: string;
  h1: string;
  intro: readonly string[];
  /** Origem do clique no rastreamento (`trackMetaContact`). */
  ctaSource: string;
  whatsappMensagem: string;
  contexto?: { titulo: string; paragrafos: readonly string[] };
  tituloServicos: string;
  /** Aplicação de cada serviço na região. Ausente = cards gerais. */
  aplicacoes?: readonly AplicacaoServico[];
  localidades: readonly { titulo: string; itens: readonly LocalidadeLink[] }[];
  /** Local com preposição ("de Recife", "da Bahia", "de cada região"). */
  deLocal: string;
  /** Ausente = texto padrão (a distância, a partir da base). */
  atendimento?: string;
  perguntas: readonly PerguntaFrequente[];
  /** JSON-LD próprio da página (além do de breadcrumb e FAQ). */
  schema: object;
}

const DIAS_PT: Record<string, string> = {
  Monday: "segunda",
  Tuesday: "terça",
  Wednesday: "quarta",
  Thursday: "quinta",
  Friday: "sexta",
  Saturday: "sábado",
  Sunday: "domingo",
};

/** "de segunda a sexta, das 8h às 18h" — derivado de `EMPRESA.atendimento`. */
export function horarioAtendimento(): string {
  const { dias, abre, fecha } = EMPRESA.atendimento;
  const hora = (h: string) => `${Number(h.slice(0, 2))}h`;
  const primeiro = DIAS_PT[dias[0]];
  const ultimo = DIAS_PT[dias[dias.length - 1]];
  return `de ${primeiro} a ${ultimo}, das ${hora(abre)} às ${hora(fecha)}`;
}

/** Como a contratação acontece a distância — igual para toda região (e para
 *  as páginas de serviço por cidade do Litoral Norte). */
export const ETAPAS_CONTRATACAO = [
  {
    titulo: "Conversa inicial",
    texto:
      "Pelo WhatsApp ou por videochamada, entendemos o negócio, o público e o que você quer resolver primeiro.",
  },
  {
    titulo: "Diagnóstico e proposta",
    texto:
      "Analisamos o que já existe — site, redes, anúncios — e enviamos uma proposta com escopo, prazo e investimento.",
  },
  {
    titulo: "Execução a distância",
    texto:
      "Criamos e configuramos tudo on-line. Cada material passa pela sua aprovação antes de ir ao ar.",
  },
  {
    titulo: "Acompanhamento",
    texto:
      "Com tudo no ar, acompanhamos os resultados e ajustamos o que for preciso, com conversas pelo WhatsApp e reuniões por videochamada.",
  },
] as const;

export function AtendimentoRegionalTemplate({
  trilha,
  badge,
  h1,
  intro,
  ctaSource,
  whatsappMensagem,
  contexto,
  tituloServicos,
  aplicacoes,
  localidades,
  deLocal,
  atendimento = `O atendimento a empresas ${deLocal} é a distância, a partir da base em ${EMPRESA.endereco.cidade}: reunião inicial por videochamada, conversas do dia a dia pelo WhatsApp e cada entrega enviada para a sua aprovação antes de ir ao ar.`,
  perguntas,
  schema,
}: AtendimentoRegionalTemplateProps) {
  const whatsappUrl = `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    whatsappMensagem,
  )}`;
  const diagnostico = servicoComPagina("diagnostico");
  const cards = aplicacoes
    ? aplicacoes.map((a) => ({
        servico: servicoComPagina(a.servico),
        texto: a.texto,
      }))
    : SERVICOS_COM_PAGINA.filter((s) => s.id !== "diagnostico").map(
        (servico) => ({ servico, texto: servico.resumo }),
      );

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <HeaderHome />
      <main>
        <Section background="navy" className="pt-28">
          <Container className="space-y-5">
            <Breadcrumbs className="text-navy-100/80" trilha={trilha} />

            <span className="inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-1.5 text-sm font-semibold text-orange-300">
              <MapPin className="h-4 w-4" aria-hidden="true" />
              {badge}
            </span>

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              {h1}
            </h1>

            {intro.map((paragrafo, i) => (
              <p
                key={i}
                className={
                  i === 0
                    ? "max-w-3xl text-lg leading-relaxed text-navy-100/85"
                    : "max-w-3xl leading-relaxed text-navy-100/75"
                }
              >
                {paragrafo}
              </p>
            ))}

            <div className="flex flex-col gap-3 pt-2 sm:flex-row">
              <MetaContactLink
                source={ctaSource}
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Pedir orçamento pelo WhatsApp
              </MetaContactLink>
              <Link
                href={diagnostico.path}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-7 py-3.5 font-semibold text-white transition-colors hover:bg-white/10"
              >
                Fazer o diagnóstico gratuito do site
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            </div>

            <p className="text-sm text-navy-100/80">
              <Link
                href="/"
                className="font-semibold text-white underline underline-offset-4 hover:text-orange-300"
              >
                Conheça a {EMPRESA.nome}
              </Link>{" "}
              — marketing digital, sites e automação com base em{" "}
              {EMPRESA.endereco.cidade} ({EMPRESA.endereco.estado}).
            </p>
          </Container>
        </Section>

        {contexto && (
          <Section>
            <Container>
              <section aria-labelledby="contexto" className="max-w-3xl">
                <h2
                  id="contexto"
                  className="mb-4 text-2xl font-bold text-zinc-900 dark:text-white"
                >
                  {contexto.titulo}
                </h2>
                <div className="space-y-4 leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {contexto.paragrafos.map((paragrafo, i) => (
                    <p key={i}>{paragrafo}</p>
                  ))}
                </div>
              </section>
            </Container>
          </Section>
        )}

        <Section background={contexto ? "muted" : "default"}>
          <Container>
            <section aria-labelledby="servicos">
              <h2
                id="servicos"
                className="mb-8 text-2xl font-bold text-zinc-900 dark:text-white"
              >
                {tituloServicos}
              </h2>
              <ul className="grid gap-6 md:grid-cols-2">
                {cards.map(({ servico, texto }) => (
                  <li key={servico.id}>
                    <Link
                      href={servico.path}
                      className="flex h-full flex-col rounded-xl border border-zinc-200 bg-white p-6 transition-colors hover:border-navy-400 dark:border-zinc-800 dark:bg-transparent dark:hover:border-cyan-500"
                    >
                      <h3 className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
                        {servico.nome}
                      </h3>
                      <p className="mb-4 flex-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {texto}
                      </p>
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-navy-600 dark:text-cyan-400">
                        Ver detalhes: {servico.nome}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        <Section>
          <Container>
            <section aria-labelledby="projecao" className="space-y-6">
              <div className="max-w-3xl space-y-3">
                <h2
                  id="projecao"
                  className="text-2xl font-bold text-zinc-900 dark:text-white"
                >
                  Projeção de tráfego: simule uma campanha
                </h2>
                <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
                  Antes de investir, vale entender a conta. Informe a verba e as
                  suas premissas e veja quantos cliques, contatos e vendas elas
                  implicam. Na proposta, a LeadForge refaz essa projeção com
                  dados do seu segmento e da sua região.
                </p>
              </div>
              <ProjecaoTrafego deLocal={deLocal} />
              <MetaContactLink
                source={`${ctaSource}_projecao`}
                href={`https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
                  `${whatsappMensagem} Quero uma projeção de tráfego para o meu negócio.`,
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-6 py-3 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Quero uma projeção para o meu negócio
              </MetaContactLink>
            </section>
          </Container>
        </Section>

        <Section background="muted">
          <Container>
            <section aria-labelledby="outras-frentes">
              <h2
                id="outras-frentes"
                className="mb-2 text-2xl font-bold text-zinc-900 dark:text-white"
              >
                Outras frentes de marketing digital
              </h2>
              <p className="mb-8 max-w-3xl text-zinc-600 dark:text-zinc-400">
                Além de sites, anúncios e CRM, a LeadForge cuida do que mantém a
                presença digital funcionando.
              </p>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {OUTRAS_FRENTES.map((frente) => {
                  const destino = servicoComPagina(frente.servico);
                  return (
                    <li
                      key={frente.slug}
                      className="flex flex-col rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-transparent"
                    >
                      <h3 className="font-semibold text-zinc-900 dark:text-white">
                        {frente.titulo}
                      </h3>
                      <p className="mt-1 flex-1 text-sm text-zinc-600 dark:text-zinc-400">
                        {frente.descricao}
                      </p>
                      <Link
                        href={destino.path}
                        className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-navy-600 hover:underline dark:text-cyan-400"
                      >
                        Ver em {destino.nome}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          </Container>
        </Section>

        {localidades.length > 0 && (
          <Section>
            <Container className="space-y-10">
              {localidades.map((grupo, g) => (
                <section
                  key={grupo.titulo}
                  aria-labelledby={`localidades-${g}`}
                >
                  <h2
                    id={`localidades-${g}`}
                    className="mb-6 text-2xl font-bold text-zinc-900 dark:text-white"
                  >
                    {grupo.titulo}
                  </h2>
                  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {grupo.itens.map((item) => (
                      <li key={item.path}>
                        <Link
                          href={item.path}
                          className="flex h-full flex-col rounded-xl border border-zinc-200 p-5 transition-colors hover:border-navy-400 dark:border-zinc-800 dark:hover:border-cyan-500"
                        >
                          <span className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
                            <MapPin
                              className="h-4 w-4 text-orange-500"
                              aria-hidden="true"
                            />
                            {item.nome}
                          </span>
                          {item.descricao && (
                            <span className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                              {item.descricao}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </Container>
          </Section>
        )}

        <Section background="dark">
          <Container>
            <section aria-labelledby="como-contratar" className="space-y-8">
              <div className="max-w-3xl space-y-3">
                <h2
                  id="como-contratar"
                  className="text-2xl font-bold text-white sm:text-3xl"
                >
                  Como funciona a contratação a distância
                </h2>
                <p className="leading-relaxed text-navy-100/80">
                  {atendimento}
                </p>
                <p className="text-sm text-navy-100/80">
                  Base em {EMPRESA.endereco.cidade} ({EMPRESA.endereco.estado}
                  ). Atendimento {horarioAtendimento()}, no horário de Brasília.
                </p>
              </div>
              <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {ETAPAS_CONTRATACAO.map((etapa, i) => (
                  <li
                    key={etapa.titulo}
                    className="rounded-xl border border-white/10 bg-white/5 p-5"
                  >
                    <span className="mb-2 block text-sm font-bold text-orange-400">
                      {i + 1}.
                    </span>
                    <h3 className="mb-2 font-semibold text-white">
                      {etapa.titulo}
                    </h3>
                    <p className="text-sm leading-relaxed text-navy-100/75">
                      {etapa.texto}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          </Container>
        </Section>

        <Section background="muted">
          <Container>
            <FaqSection perguntas={perguntas} />
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
