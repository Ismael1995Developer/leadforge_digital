import localFont from "next/font/local";
import {
  ArrowRight,
  CalendarCheck,
  Droplets,
  Flower2,
  Gem,
  Hand,
  HeartHandshake,
  Leaf,
  Quote,
  ShieldCheck,
  Sparkles,
  Sun,
} from "lucide-react";
import type { DemoLandingPage } from "@website/content/demoLandingPages";
import { DemoActionNote, DemoBar, DemoLeadForgeCta } from "./DemoChrome";
import { SectionLink } from "../shared/SectionLink";

// Playfair Display self-hosted (OFL). `next/font/google` baixa o CSS no
// `next build` e o loader quebra com TypeError (null[1]) quando a resposta
// vem vazia/malformada — flaky no CI. Arquivos locais evitam essa rede.
const display = localFont({
  src: [
    {
      path: "./fonts/playfair-display-latin-500-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/playfair-display-latin-600-normal.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "./fonts/playfair-display-latin-700-normal.woff2",
      weight: "700",
      style: "normal",
    },
    {
      path: "./fonts/playfair-display-latin-500-italic.woff2",
      weight: "500",
      style: "italic",
    },
    {
      path: "./fonts/playfair-display-latin-600-italic.woff2",
      weight: "600",
      style: "italic",
    },
    {
      path: "./fonts/playfair-display-latin-700-italic.woff2",
      weight: "700",
      style: "italic",
    },
  ],
  display: "swap",
});

const tratamentos = [
  {
    icon: Droplets,
    nome: "Limpeza de pele profunda",
    texto: "Extração cuidadosa, esfoliação e máscara calmante.",
  },
  {
    icon: Sparkles,
    nome: "Peeling de diamante",
    texto: "Renovação celular para textura uniforme e viço.",
  },
  {
    icon: Hand,
    nome: "Drenagem linfática",
    texto: "Alívio do inchaço e sensação imediata de leveza.",
  },
  {
    icon: Leaf,
    nome: "Massagem modeladora",
    texto: "Técnica manual para contorno e bem-estar corporal.",
  },
  {
    icon: Sun,
    nome: "Clareamento de manchas",
    texto: "Protocolo gradual com ativos dermocosméticos.",
  },
  {
    icon: Gem,
    nome: "Design de sobrancelhas",
    texto: "Visagismo para valorizar o seu olhar.",
  },
];

const jornada = [
  {
    titulo: "Avaliação",
    texto: "Conversa sem pressa para entender a sua pele e o seu objetivo.",
  },
  {
    titulo: "Plano sob medida",
    texto: "Protocolo com número de sessões e valores claros desde o início.",
  },
  {
    titulo: "Sessões",
    texto: "Atendimento individual em sala reservada, no seu horário.",
  },
  {
    titulo: "Acompanhamento",
    texto: "Retorno programado e orientação de cuidados em casa.",
  },
];

const depoimentos = [
  {
    nome: "Carolina M.",
    texto:
      "Me senti acolhida desde a avaliação. Saí com um plano claro e sem nenhuma pressão para fechar pacote.",
  },
  {
    nome: "Fernanda L.",
    texto:
      "A drenagem virou meu momento da semana. Ambiente lindo, silencioso e super cuidadoso.",
  },
  {
    nome: "Juliana R.",
    texto:
      "Minha pele nunca esteve tão uniforme. Amo receber as orientações pelo WhatsApp depois de cada sessão.",
  },
];

const perguntas = [
  {
    pergunta: "A avaliação tem custo?",
    resposta:
      "A primeira avaliação é cortesia e dura cerca de 40 minutos, com análise de pele e indicação do protocolo.",
  },
  {
    pergunta: "Em quantas sessões vejo resultado?",
    resposta:
      "Depende do tratamento e da sua pele. Na avaliação você recebe a estimativa de sessões do seu plano.",
  },
  {
    pergunta: "Posso parcelar os tratamentos?",
    resposta:
      "Sim. Protocolos com mais de uma sessão podem ser parcelados no cartão.",
  },
];

export function ClinicaEsteticaDemo({ demo }: { demo: DemoLandingPage }) {
  return (
    <div className="bg-[#FBF6F3] text-stone-700">
      <div className="sticky top-0 z-50">
        <DemoBar demo={demo} />
        <header className="border-b border-rose-900/10 bg-[#FBF6F3]/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
            <SectionLink section="inicio" className="flex items-center gap-2">
              <Flower2 className="h-7 w-7 text-rose-400" strokeWidth={1.5} />
              <span
                className={`${display.className} whitespace-nowrap text-2xl font-semibold text-stone-900`}
              >
                Lumina{" "}
                <span className="font-medium italic text-rose-500">
                  Estética
                </span>
              </span>
            </SectionLink>
            <nav className="hidden items-center gap-8 text-sm font-medium text-stone-500 md:flex">
              <SectionLink
                section="tratamentos"
                className="hover:text-rose-500"
              >
                Tratamentos
              </SectionLink>
              <SectionLink section="jornada" className="hover:text-rose-500">
                Como funciona
              </SectionLink>
              <SectionLink section="duvidas" className="hover:text-rose-500">
                Dúvidas
              </SectionLink>
            </nav>
            <SectionLink
              section="agendar"
              className="rounded-full bg-stone-900 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
            >
              Agendar<span className="hidden sm:inline"> avaliação</span>
            </SectionLink>
          </div>
        </header>
      </div>

      <main>
        <section
          id="inicio"
          className="relative overflow-hidden px-4 pb-24 pt-16 sm:px-6 lg:pt-24"
        >
          <div className="absolute -right-32 -top-32 h-96 w-96 rounded-full bg-rose-200/50 blur-3xl" />
          <div className="absolute -bottom-40 left-0 h-80 w-80 rounded-full bg-amber-100/70 blur-3xl" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-16 lg:grid-cols-2">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-rose-500">
                Clínica de estética facial e corporal
              </p>
              <h1
                className={`${display.className} mt-6 text-5xl font-semibold leading-[1.1] text-stone-900 sm:text-6xl`}
              >
                Sua melhor versão,{" "}
                <span className="italic text-rose-500">com naturalidade.</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-stone-600">
                Tratamentos personalizados em um espaço acolhedor, com avaliação
                individual e um plano pensado para a sua pele — sem exageros e
                sem pressa.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <SectionLink
                  section="agendar"
                  className="inline-flex items-center justify-center rounded-full bg-rose-500 px-8 py-4 font-semibold text-white shadow-xl shadow-rose-500/25 transition-transform hover:scale-[1.03]"
                >
                  Agendar avaliação gratuita
                  <ArrowRight className="ml-2 h-5 w-5" />
                </SectionLink>
                <SectionLink
                  section="tratamentos"
                  className="inline-flex items-center justify-center rounded-full border border-stone-900/15 px-8 py-4 font-semibold text-stone-800 transition-colors hover:border-rose-400 hover:text-rose-500"
                >
                  Conhecer tratamentos
                </SectionLink>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-md">
              <div className="aspect-[4/5] rounded-t-full bg-gradient-to-b from-rose-200 via-rose-100 to-amber-50 p-3 shadow-2xl shadow-rose-300/40">
                <div className="flex h-full flex-col items-center justify-center rounded-t-full border border-white/70 bg-white/30">
                  <Flower2
                    className="h-40 w-40 text-rose-400/80"
                    strokeWidth={0.9}
                  />
                  <p
                    className={`${display.className} mt-4 text-2xl italic text-rose-500`}
                  >
                    cuidado que se sente
                  </p>
                </div>
              </div>
              <div className="absolute -left-8 top-1/4 flex items-center gap-3 rounded-2xl bg-white/90 px-4 py-3 shadow-xl backdrop-blur">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-500">
                  <CalendarCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xs text-stone-500">Avaliação</p>
                  <p className="text-sm font-semibold text-stone-900">
                    Individual e sem custo
                  </p>
                </div>
              </div>
              <div className="absolute -right-6 bottom-12 flex items-center gap-3 rounded-2xl bg-white/90 px-4 py-3 shadow-xl backdrop-blur">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xs text-stone-500">Produtos</p>
                  <p className="text-sm font-semibold text-stone-900">
                    Linha dermocosmética
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="tratamentos" className="bg-white px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-rose-500">
                Tratamentos
              </p>
              <h2
                className={`${display.className} mt-4 text-4xl font-semibold text-stone-900 sm:text-5xl`}
              >
                Cuidados para rosto e corpo
              </h2>
            </div>
            <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {tratamentos.map((t) => (
                <article
                  key={t.nome}
                  className="group rounded-3xl border border-rose-900/5 bg-[#FBF6F3] p-8 transition-all hover:-translate-y-1 hover:bg-white hover:shadow-xl hover:shadow-rose-200/50"
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-rose-500 shadow-sm transition-colors group-hover:bg-rose-500 group-hover:text-white">
                    <t.icon className="h-6 w-6" strokeWidth={1.6} />
                  </span>
                  <h3
                    className={`${display.className} mt-6 text-2xl font-semibold text-stone-900`}
                  >
                    {t.nome}
                  </h3>
                  <p className="mt-2 leading-relaxed text-stone-600">
                    {t.texto}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="jornada" className="px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <h2
              className={`${display.className} text-center text-4xl font-semibold text-stone-900 sm:text-5xl`}
            >
              Sua jornada na{" "}
              <span className="italic text-rose-500">Lumina</span>
            </h2>
            <ol className="mt-16 grid gap-10 md:grid-cols-4">
              {jornada.map((j, i) => (
                <li key={j.titulo} className="relative text-center">
                  {i < jornada.length - 1 && (
                    <span className="absolute left-1/2 top-7 hidden h-px w-full bg-rose-200 md:block" />
                  )}
                  <span
                    className={`${display.className} relative mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-500 text-xl font-semibold text-white ring-8 ring-[#FBF6F3]`}
                  >
                    {i + 1}
                  </span>
                  <h3 className="mt-6 text-lg font-semibold text-stone-900">
                    {j.titulo}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-stone-600">
                    {j.texto}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="bg-stone-900 px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <div className="text-center">
              <h2
                className={`${display.className} text-4xl font-semibold text-white sm:text-5xl`}
              >
                Quem viveu a experiência
              </h2>
              <p className="mt-2 text-sm text-white/50">
                Depoimentos de exemplo desta página demonstrativa.
              </p>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-3">
              {depoimentos.map((d) => (
                <figure
                  key={d.nome}
                  className="rounded-3xl border border-white/10 bg-white/5 p-8"
                >
                  <Quote className="h-8 w-8 text-rose-300" />
                  <blockquote
                    className={`${display.className} mt-4 text-lg italic leading-relaxed text-white/90`}
                  >
                    {d.texto}
                  </blockquote>
                  <figcaption className="mt-6 text-sm font-semibold uppercase tracking-widest text-rose-300">
                    {d.nome}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section id="duvidas" className="px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-3xl">
            <h2
              className={`${display.className} text-center text-4xl font-semibold text-stone-900 sm:text-5xl`}
            >
              Dúvidas frequentes
            </h2>
            <div className="mt-12 space-y-4">
              {perguntas.map((q) => (
                <details
                  key={q.pergunta}
                  className="group rounded-2xl border border-rose-900/10 bg-white p-6"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-stone-900">
                    {q.pergunta}
                    <span className="ml-4 text-2xl text-rose-500 transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 leading-relaxed text-stone-600">
                    {q.resposta}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section id="agendar" className="px-4 pb-24 sm:px-6">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-[2.5rem] bg-gradient-to-br from-rose-400 via-rose-500 to-rose-600 p-10 text-center text-white shadow-2xl shadow-rose-500/30 sm:p-16">
            <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
            <div className="relative">
              <HeartHandshake className="mx-auto h-12 w-12 text-white/90" />
              <h2
                className={`${display.className} mt-5 text-4xl font-semibold sm:text-5xl`}
              >
                Agende sua avaliação <span className="italic">sem custo</span>
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-lg text-white/85">
                Converse com a nossa equipe, tire suas dúvidas e descubra o
                tratamento ideal para você.
              </p>
              <SectionLink
                section="leadforge"
                className="mt-8 inline-flex items-center justify-center rounded-full bg-white px-8 py-4 text-lg font-semibold text-rose-600 shadow-xl transition-transform hover:scale-[1.03]"
              >
                Agendar pelo WhatsApp
                <ArrowRight className="ml-2 h-5 w-5" />
              </SectionLink>
              <DemoActionNote className="mt-4" />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-rose-900/10 px-4 py-8 text-center text-sm text-stone-500">
        Lumina Estética é uma empresa fictícia, criada para demonstração.
      </footer>

      <DemoLeadForgeCta demo={demo} />
    </div>
  );
}
