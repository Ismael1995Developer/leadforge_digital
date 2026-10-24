import Link from "next/link";
import { ArrowRight, CalendarDays, MapPin, MessageCircle } from "lucide-react";
import HeaderHome from "../layout/HeaderHome";
import { Footer } from "../layout/Footer";
import { WhatsAppFloat } from "@website/components/shared/WhatsAppFloat";
import { Breadcrumbs } from "@website/components/shared/Breadcrumbs";
import { MetaContactLink } from "@website/components/shared/MetaContactLink";
import { LeadCtaButton } from "@website/components/shared/LeadCtaButton";
import { FaqSection } from "@website/components/shared/FaqSection";
import { ProjecaoTrafego } from "@website/components/shared/ProjecaoTrafego";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";
import { Contact } from "../sections/Contact";
import {
  ETAPAS_CONTRATACAO,
  horarioAtendimento,
} from "./AtendimentoRegionalTemplate";
import {
  EMPRESA,
  SERVICOS_COM_PAGINA,
  servicoComPagina,
  servicoSchema,
} from "@backend/lib/site";
import {
  SERVICOS_LOCAIS,
  origemDoLead,
  paginasRelacionadas,
  pathServicoLocal,
  type PaginaServicoLocal,
} from "@website/content/litoral-norte";

/**
 * Landing page de um serviço numa localidade do Litoral Norte gaúcho. Fica
 * fora do menu — chega-se a ela pela busca, por anúncio ou pelo hub do
 * serviço — e só monta peças que o site já usa: hero e cards das páginas
 * regionais, Breadcrumbs e FaqSection (que emitem o próprio JSON-LD), CTA de
 * WhatsApp rastreado, o popup de lead (origem com serviço e cidade; a URL com
 * as UTMs vai junto) e o formulário de contato. O texto vem de
 * `WebSite/src/content/litoral-norte/`.
 */

const CTA_PRIMARIO =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-7 py-3.5 font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]";
const CTA_SECUNDARIO =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-white/30 px-7 py-3.5 font-semibold text-white transition-colors hover:bg-white/10";
const TITULO_SECAO = "text-2xl font-bold text-zinc-900 dark:text-white";
const CARD =
  "rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-transparent";

/**
 * Mantém nomes com hífen ("Xangri-Lá") numa linha só nos títulos: o
 * navegador quebra depois do hífen e deixava "Xangri-" sozinho no fim da
 * linha. O texto não muda — só ganha um span `whitespace-nowrap`.
 */
export function semQuebraNoHifen(texto: string): React.ReactNode {
  return texto.split(/(\p{L}+-\p{L}+)/u).map((parte, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap">
        {parte}
      </span>
    ) : (
      parte
    ),
  );
}

interface LinkInterno {
  href: string;
  texto: string;
}

/** Links da seção "Continue explorando": hub, vizinhos e páginas-chave. */
function linksInternos(pagina: PaginaServicoLocal): LinkInterno[] {
  const servico = servicoComPagina(pagina.servico);
  const { nomeCurto } = SERVICOS_LOCAIS[pagina.servico];
  const { mesmoLocal, mesmoServico } = paginasRelacionadas(pagina);
  const local = pagina.localidade.nome;

  // Outro serviço: a página dele nesta cidade, se existir; senão o hub.
  const outrosServicos = SERVICOS_COM_PAGINA.filter(
    (s) => s.id !== pagina.servico && s.id in SERVICOS_LOCAIS,
  ).map((s) => {
    const outro = SERVICOS_LOCAIS[s.id as keyof typeof SERVICOS_LOCAIS];
    const local_ = mesmoLocal.find((p) => p.servico === s.id);
    return local_
      ? {
          href: pathServicoLocal(local_),
          texto: `${outro.nomeCurto} em ${local}`,
        }
      : { href: s.path, texto: outro.nomeCurto };
  });

  return [
    { href: servico.path, texto: `${nomeCurto}: como funciona o serviço` },
    ...outrosServicos,
    ...mesmoServico.map((p) => ({
      href: pathServicoLocal(p),
      texto: `${nomeCurto} em ${p.localidade.nome}`,
    })),
    { href: "/atendimento/rs", texto: "Atendimento no Rio Grande do Sul" },
    { href: "/diagnostico", texto: "Diagnóstico gratuito do seu site" },
  ];
}

export function ServicoLocalTemplate({
  pagina,
}: {
  pagina: PaginaServicoLocal;
}) {
  const config = SERVICOS_LOCAIS[pagina.servico];
  const servico = servicoComPagina(pagina.servico);
  const { localidade } = pagina;
  const path = pathServicoLocal(pagina);
  const origem = origemDoLead(pagina);
  const ctaSource = `lp_${pagina.servico}_${localidade.slug}`;
  const whatsappUrl = `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    config.mensagemWhatsapp(localidade.nome),
  )}`;

  // Nome e descrição do Service saem do que está NA TELA (H1 e 1º parágrafo):
  // dado estruturado que a página não mostra é sinal fraco e fora da regra.
  const schema = servicoSchema({
    nome: pagina.h1,
    descricao: pagina.hero[0],
    path,
    serviceType: config.serviceType,
    areaServed: localidade.areaServida,
  });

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
            <Breadcrumbs
              className="text-navy-100/80"
              trilha={[
                { nome: "Início", path: "/" },
                { nome: "Serviços", path: "/servicos" },
                { nome: config.nomeCurto, path: servico.path },
                { nome: localidade.nome, path },
              ]}
            />

            <span className="inline-flex items-center gap-2 rounded-full border border-orange-400/30 bg-orange-400/10 px-4 py-1.5 text-sm font-semibold text-orange-300">
              <MapPin className="h-4 w-4" aria-hidden="true" />
              {localidade.rotulo} · atendimento remoto
            </span>

            <h1 className="max-w-4xl text-3xl font-extrabold leading-tight text-white sm:text-4xl lg:text-5xl">
              {semQuebraNoHifen(pagina.h1)}
            </h1>

            <p className="max-w-3xl text-lg leading-relaxed text-navy-100/85">
              {pagina.hero[0]}
            </p>

            {/* Os botões vêm logo depois da proposta de valor: no celular,
                o resto do hero empurrava o CTA para fora da primeira tela. */}
            <div className="flex flex-col gap-3 pt-2 sm:flex-row">
              <MetaContactLink
                source={ctaSource}
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={CTA_PRIMARIO}
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Pedir proposta pelo WhatsApp
              </MetaContactLink>
              <LeadCtaButton origin={origem} className={CTA_SECUNDARIO}>
                Prefiro deixar meu contato
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </LeadCtaButton>
            </div>

            {pagina.hero.slice(1).map((paragrafo, i) => (
              <p
                key={i}
                className="max-w-3xl text-sm leading-relaxed text-navy-100/75"
              >
                {paragrafo}
              </p>
            ))}
          </Container>
        </Section>

        <Section>
          <Container>
            <section aria-labelledby="contexto" className="max-w-3xl">
              <h2 id="contexto" className={`mb-4 ${TITULO_SECAO}`}>
                {semQuebraNoHifen(pagina.contexto.titulo)}
              </h2>
              <div className="space-y-4 leading-relaxed text-zinc-600 dark:text-zinc-400">
                {pagina.contexto.paragrafos.map((paragrafo, i) => (
                  <p key={i}>{paragrafo}</p>
                ))}
              </div>
            </section>
          </Container>
        </Section>

        <Section background="muted">
          <Container>
            <section aria-labelledby="calendario">
              <h2 id="calendario" className={`mb-8 ${TITULO_SECAO}`}>
                {semQuebraNoHifen(pagina.calendario.titulo)}
              </h2>
              <ol className="grid gap-6 md:grid-cols-3">
                {pagina.calendario.fases.map((fase) => (
                  <li key={fase.fase} className={CARD}>
                    <span className="mb-2 inline-flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-orange-500">
                      <CalendarDays className="h-4 w-4" aria-hidden="true" />
                      {fase.fase}
                    </span>
                    <h3 className="mb-2 text-lg font-semibold text-zinc-900 dark:text-white">
                      {fase.objetivo}
                    </h3>
                    <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {fase.texto}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          </Container>
        </Section>

        <Section>
          <Container>
            <section aria-labelledby="problemas">
              <h2 id="problemas" className={`mb-8 ${TITULO_SECAO}`}>
                Problemas comuns e como a LeadForge resolve
              </h2>
              <ul className="grid gap-6 md:grid-cols-2">
                {pagina.problemas.map((item) => (
                  <li key={item.problema} className={CARD}>
                    <h3 className="mb-3 font-semibold text-zinc-900 dark:text-white">
                      {item.problema}
                    </h3>
                    <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      <strong className="text-navy-600 dark:text-cyan-400">
                        Como resolvemos:
                      </strong>{" "}
                      {item.solucao}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        <Section background="muted">
          <Container>
            <section aria-labelledby="beneficios">
              <h2 id="beneficios" className={`mb-8 ${TITULO_SECAO}`}>
                {config.tituloBeneficios}
              </h2>
              <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {pagina.beneficios.map((item) => (
                  <li key={item.titulo} className={CARD}>
                    <h3 className="mb-2 font-semibold text-zinc-900 dark:text-white">
                      {item.titulo}
                    </h3>
                    <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {item.texto}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        <Section>
          <Container>
            <section aria-labelledby="segmentos">
              <h2 id="segmentos" className={`mb-8 ${TITULO_SECAO}`}>
                Segmentos atendidos {semQuebraNoHifen(localidade.deNome)}
              </h2>
              <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {pagina.segmentos.map((item) => (
                  <li key={item.titulo} className={CARD}>
                    <h3 className="mb-2 font-semibold text-zinc-900 dark:text-white">
                      {item.titulo}
                    </h3>
                    <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {item.texto}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        {config.projecao && (
          <Section background="muted">
            <Container>
              <section aria-labelledby="projecao" className="space-y-6">
                <div className="max-w-3xl space-y-3">
                  <h2 id="projecao" className={TITULO_SECAO}>
                    Projeção de tráfego: simule uma campanha
                  </h2>
                  <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
                    Antes de investir, vale entender a conta. Informe a verba e
                    as suas premissas e veja quantos cliques, contatos e vendas
                    elas implicam. Na proposta, a LeadForge refaz essa projeção
                    com dados do seu segmento e da fase do ano.
                  </p>
                </div>
                <ProjecaoTrafego deLocal={localidade.deNome} />
              </section>
            </Container>
          </Section>
        )}

        <Section background="dark">
          <Container>
            <section aria-labelledby="como-trabalhamos" className="space-y-8">
              <div className="max-w-3xl space-y-3">
                <h2
                  id="como-trabalhamos"
                  className="text-2xl font-bold text-white sm:text-3xl"
                >
                  Como a LeadForge trabalha com empresas{" "}
                  {semQuebraNoHifen(localidade.deNome)}
                </h2>
                <p className="leading-relaxed text-navy-100/80">
                  O atendimento é remoto, a partir da base em{" "}
                  {EMPRESA.endereco.cidade}: reunião inicial por videochamada,
                  conversas do dia a dia pelo WhatsApp e cada entrega enviada
                  para a sua aprovação antes de ir ao ar. A LeadForge não tem
                  escritório em {localidade.nome}.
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
          <Container className="space-y-10">
            <FaqSection perguntas={pagina.perguntas} />

            <section
              aria-labelledby="continue-explorando"
              className="border-t border-zinc-200 pt-8 dark:border-zinc-800"
            >
              <h2
                id="continue-explorando"
                className="mb-4 text-xl font-bold text-zinc-900 dark:text-white"
              >
                Continue explorando
              </h2>
              <ul className="flex flex-wrap gap-x-6 gap-y-2 text-navy-600 dark:text-cyan-400">
                {linksInternos(pagina).map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="underline-offset-2 hover:underline"
                    >
                      {link.texto}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </Container>
        </Section>

        <Section background="navy">
          <Container className="space-y-5 text-center">
            <h2 className="text-2xl font-bold text-white sm:text-3xl">
              {config.ctaFinal.titulo}
            </h2>
            <p className="mx-auto max-w-2xl leading-relaxed text-navy-100/80">
              {config.ctaFinal.texto(localidade.deNome)}
            </p>
            <div className="flex flex-col justify-center gap-3 sm:flex-row">
              <MetaContactLink
                source={`${ctaSource}_final`}
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={CTA_PRIMARIO}
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                Falar no WhatsApp
              </MetaContactLink>
              <LeadCtaButton origin={origem} className={CTA_SECUNDARIO}>
                Deixar meu contato
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </LeadCtaButton>
            </div>
          </Container>
        </Section>

        <Contact />
      </main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}
