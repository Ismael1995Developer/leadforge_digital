import localFont from "next/font/local";
import {
  ArrowRight,
  Bath,
  Bone,
  CalendarCheck,
  Camera,
  Cat,
  Check,
  Dog,
  Heart,
  Leaf,
  PawPrint,
  Quote,
  Scissors,
  ShieldCheck,
  Sparkles,
  Truck,
} from "lucide-react";
import type { DemoLandingPage } from "@website/content/demoLandingPages";
import { DemoActionNote, DemoBar, DemoLeadForgeCta } from "./DemoChrome";
import { SectionLink } from "../shared/SectionLink";

// Fredoka self-hosted (OFL) pelo mesmo motivo do demo da clínica estética:
// `next/font/google` deixa o `next build` dependente da rede do Google.
const fredoka = localFont({
  src: [
    { path: "./fonts/fredoka-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/fredoka-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/fredoka-latin-700-normal.woff2", weight: "700" },
  ],
  style: "normal",
  display: "swap",
});

const servicos = [
  {
    icon: Bath,
    nome: "Banho relaxante",
    descricao: "Shampoo neutro, secagem em baixa temperatura e perfume suave.",
    preco: "a partir de R$ 55",
  },
  {
    icon: Scissors,
    nome: "Banho e tosa",
    descricao: "Tosa na tesoura ou na máquina, no estilo que você escolher.",
    preco: "a partir de R$ 85",
    destaque: true,
  },
  {
    icon: Sparkles,
    nome: "Hidratação de pelagem",
    descricao: "Máscara nutritiva para pelos macios, brilhantes e sem nós.",
    preco: "a partir de R$ 40",
  },
  {
    icon: Truck,
    nome: "Táxi dog",
    descricao: "Buscamos e levamos seu pet em casa, com caixa de transporte.",
    preco: "a partir de R$ 20",
  },
];

const diferenciais = [
  {
    icon: Leaf,
    titulo: "Produtos hipoalergênicos",
    texto: "Linha própria para peles sensíveis, sem corantes agressivos.",
  },
  {
    icon: Camera,
    titulo: "Fotos durante o banho",
    texto: "Você acompanha tudo pelo WhatsApp enquanto seu pet é cuidado.",
  },
  {
    icon: ShieldCheck,
    titulo: "Sem sedação",
    texto: "Manejo com paciência e pausas: o bem-estar vem antes da pressa.",
  },
];

const passos = [
  {
    titulo: "Escolha o serviço",
    texto: "Banho, tosa ou hidratação, com o preço claro antes de agendar.",
  },
  {
    titulo: "Marque o horário",
    texto: "Confirmamos pelo WhatsApp e, se quiser, buscamos seu pet.",
  },
  {
    titulo: "Receba de volta",
    texto: "Cheiroso, feliz e com um lacinho — foto enviada antes da entrega.",
  },
];

const depoimentos = [
  {
    nome: "Tutora da Mel",
    pet: "Shih-tzu, 4 anos",
    texto:
      "A Mel tinha medo de banho e hoje sai abanando o rabo. Adoro receber as fotos no meio da tarde.",
  },
  {
    nome: "Tutor do Thor",
    pet: "Golden, 2 anos",
    texto:
      "O táxi dog salvou minha rotina. Buscam, cuidam e devolvem no horário combinado.",
  },
  {
    nome: "Tutora da Nina",
    pet: "Gata persa, 6 anos",
    texto:
      "Primeiro lugar em que a Nina ficou tranquila. Dá para ver o carinho da equipe.",
  },
];

const perguntas = [
  {
    pergunta: "Vocês atendem gatos?",
    resposta:
      "Sim. Gatos são atendidos em horário separado, em sala silenciosa e sem contato com cães.",
  },
  {
    pergunta: "Preciso levar a carteira de vacinação?",
    resposta:
      "Sim, pedimos a vacinação em dia no primeiro atendimento para proteger todos os pets.",
  },
  {
    pergunta: "Quanto tempo demora o banho e tosa?",
    resposta:
      "Em média de 1h30 a 2h30, conforme o porte e a pelagem. Avisamos quando estiver pronto.",
  },
];

export function PetshopDemo({ demo }: { demo: DemoLandingPage }) {
  return (
    <div className="bg-[#FFF8EC] text-stone-800">
      <div className="sticky top-0 z-50">
        <DemoBar demo={demo} />
        <header className="border-b border-amber-900/10 bg-[#FFF8EC]/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
            <SectionLink section="inicio" className="flex items-center gap-2">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-400 text-stone-900 shadow-sm">
                <PawPrint className="h-5 w-5" />
              </span>
              <span
                className={`${fredoka.className} text-xl font-bold text-stone-900`}
              >
                Vila Pet <span className="text-emerald-600">Spa</span>
              </span>
            </SectionLink>
            <nav className="hidden items-center gap-8 text-sm font-semibold text-stone-600 md:flex">
              <SectionLink
                section="servicos"
                className="hover:text-emerald-700"
              >
                Serviços
              </SectionLink>
              <SectionLink
                section="como-funciona"
                className="hover:text-emerald-700"
              >
                Como funciona
              </SectionLink>
              <SectionLink section="duvidas" className="hover:text-emerald-700">
                Dúvidas
              </SectionLink>
            </nav>
            <SectionLink
              section="agendar"
              className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-emerald-600/25 transition-transform hover:scale-[1.04]"
            >
              Agendar
            </SectionLink>
          </div>
        </header>
      </div>

      <main>
        <section
          id="inicio"
          className="relative overflow-hidden px-4 pb-20 pt-14 sm:px-6 lg:pt-20"
        >
          <PawPrint className="absolute -left-10 bottom-4 h-32 w-32 rotate-[-20deg] text-amber-300/40" />
          <Bone className="absolute bottom-10 right-1/3 h-16 w-16 rotate-12 text-emerald-300/40" />
          <div className="mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-2">
            <div className="relative">
              <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-emerald-700 shadow-sm">
                <Heart className="h-4 w-4 fill-rose-400 text-rose-400" />
                Banho e tosa com carinho de verdade
              </span>
              <h1
                className={`${fredoka.className} mt-6 text-5xl font-bold leading-[1.05] text-stone-900 sm:text-6xl`}
              >
                Seu pet{" "}
                <span className="whitespace-nowrap">
                  <span className="relative isolate inline-block text-emerald-600">
                    cheiroso
                    <span className="absolute -bottom-1 left-0 h-3 w-full rounded-full bg-amber-300/70 -z-10" />
                  </span>
                  ,
                </span>{" "}
                feliz e sem estresse.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-stone-600">
                Banho, tosa e hidratação com produtos hipoalergênicos, fotos
                durante o atendimento e táxi dog para você não sair de casa.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <SectionLink
                  section="agendar"
                  className="inline-flex items-center justify-center rounded-2xl bg-emerald-600 px-7 py-4 text-base font-bold text-white shadow-xl shadow-emerald-600/25 transition-transform hover:scale-[1.03]"
                >
                  Agendar banho
                  <ArrowRight className="ml-2 h-5 w-5" />
                </SectionLink>
                <SectionLink
                  section="servicos"
                  className="inline-flex items-center justify-center rounded-2xl border-2 border-stone-900/10 bg-white px-7 py-4 text-base font-bold text-stone-800 transition-colors hover:border-emerald-600/40"
                >
                  Ver serviços e preços
                </SectionLink>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-stone-600">
                {["Cães e gatos", "Sem sedação", "Busca e entrega"].map(
                  (item) => (
                    <li key={item} className="flex items-center gap-1.5">
                      <Check className="h-4 w-4 text-emerald-600" />
                      {item}
                    </li>
                  ),
                )}
              </ul>
            </div>

            <div className="relative mx-auto w-full max-w-md">
              <div className="aspect-square rounded-[3rem] bg-gradient-to-br from-amber-300 via-amber-400 to-orange-400 p-8 shadow-2xl shadow-amber-500/30">
                <div className="flex h-full items-center justify-center rounded-[2.25rem] bg-white/25 ring-1 ring-white/50">
                  <Dog
                    className="h-48 w-48 text-white drop-shadow-lg"
                    strokeWidth={1.4}
                  />
                </div>
              </div>
              <div className="absolute -left-6 top-10 flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-xl">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                  <CalendarCheck className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xs text-stone-500">Próximo horário</p>
                  <p className="text-sm font-bold text-stone-900">
                    Hoje, 14h30
                  </p>
                </div>
              </div>
              <div className="absolute -right-4 bottom-16 flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-xl">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-500">
                  <Camera className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xs text-stone-500">Fotos no WhatsApp</p>
                  <p className="text-sm font-bold text-stone-900">
                    Durante o banho
                  </p>
                </div>
              </div>
              <div className="absolute -bottom-5 left-10 flex items-center gap-2 rounded-full bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-xl">
                <Cat className="h-4 w-4 text-amber-300" />
                Horário exclusivo para gatos
              </div>
            </div>
          </div>
        </section>

        <section id="servicos" className="bg-white px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <p className="font-bold uppercase tracking-widest text-emerald-600">
                Serviços
              </p>
              <h2
                className={`${fredoka.className} mt-3 text-4xl font-bold text-stone-900`}
              >
                Tudo o que seu pet precisa em um só lugar
              </h2>
            </div>
            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {servicos.map((s) => (
                <article
                  key={s.nome}
                  className={`relative flex flex-col rounded-3xl p-6 transition-transform hover:-translate-y-1 ${
                    s.destaque
                      ? "bg-emerald-600 text-white shadow-2xl shadow-emerald-600/30"
                      : "bg-[#FFF8EC] text-stone-800"
                  }`}
                >
                  {s.destaque && (
                    <span className="absolute -top-3 right-5 rounded-full bg-amber-400 px-3 py-1 text-xs font-bold text-stone-900">
                      Mais pedido
                    </span>
                  )}
                  <span
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                      s.destaque
                        ? "bg-white/15 text-white"
                        : "bg-white text-emerald-600"
                    }`}
                  >
                    <s.icon className="h-6 w-6" />
                  </span>
                  <h3 className={`${fredoka.className} mt-5 text-xl font-bold`}>
                    {s.nome}
                  </h3>
                  <p
                    className={`mt-2 flex-grow text-sm leading-relaxed ${
                      s.destaque ? "text-white/85" : "text-stone-600"
                    }`}
                  >
                    {s.descricao}
                  </p>
                  <p className="mt-5 text-sm font-bold">{s.preco}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 py-20 sm:px-6">
          <div className="mx-auto grid max-w-7xl gap-6 md:grid-cols-3">
            {diferenciais.map((d) => (
              <div
                key={d.titulo}
                className="flex gap-4 rounded-3xl bg-white p-6 shadow-sm"
              >
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-600">
                  <d.icon className="h-6 w-6" />
                </span>
                <div>
                  <h3 className="font-bold text-stone-900">{d.titulo}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-stone-600">
                    {d.texto}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="como-funciona" className="bg-stone-900 px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <h2
              className={`${fredoka.className} text-center text-4xl font-bold text-white`}
            >
              Agendar é simples assim
            </h2>
            <ol className="mt-12 grid gap-6 md:grid-cols-3">
              {passos.map((p, i) => (
                <li
                  key={p.titulo}
                  className="rounded-3xl border border-white/10 bg-white/5 p-7"
                >
                  <span
                    className={`${fredoka.className} flex h-12 w-12 items-center justify-center rounded-full bg-amber-400 text-xl font-bold text-stone-900`}
                  >
                    {i + 1}
                  </span>
                  <h3 className="mt-5 text-lg font-bold text-white">
                    {p.titulo}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/70">
                    {p.texto}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <div className="text-center">
              <h2
                className={`${fredoka.className} text-4xl font-bold text-stone-900`}
              >
                Quem é cliente, volta
              </h2>
              <p className="mt-2 text-sm text-stone-500">
                Depoimentos de exemplo desta página demonstrativa.
              </p>
            </div>
            <div className="mt-12 grid gap-6 md:grid-cols-3">
              {depoimentos.map((d) => (
                <figure
                  key={d.nome}
                  className="rounded-3xl bg-white p-7 shadow-sm"
                >
                  <Quote className="h-8 w-8 text-amber-400" />
                  <blockquote className="mt-4 leading-relaxed text-stone-700">
                    {d.texto}
                  </blockquote>
                  <figcaption className="mt-5 flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <PawPrint className="h-5 w-5" />
                    </span>
                    <span>
                      <span className="block text-sm font-bold text-stone-900">
                        {d.nome}
                      </span>
                      <span className="block text-xs text-stone-500">
                        {d.pet}
                      </span>
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section id="duvidas" className="bg-white px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-3xl">
            <h2
              className={`${fredoka.className} text-center text-4xl font-bold text-stone-900`}
            >
              Dúvidas frequentes
            </h2>
            <div className="mt-10 space-y-4">
              {perguntas.map((q) => (
                <details
                  key={q.pergunta}
                  className="group rounded-2xl bg-[#FFF8EC] p-5 open:shadow-sm"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between font-bold text-stone-900">
                    {q.pergunta}
                    <span className="ml-4 text-2xl text-emerald-600 transition-transform group-open:rotate-45">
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

        <section id="agendar" className="px-4 py-20 sm:px-6">
          <div className="mx-auto max-w-5xl overflow-hidden rounded-[2.5rem] bg-gradient-to-br from-emerald-600 to-emerald-700 p-10 text-center text-white shadow-2xl shadow-emerald-700/30 sm:p-14">
            <PawPrint className="mx-auto h-12 w-12 text-amber-300" />
            <h2
              className={`${fredoka.className} mt-5 text-4xl font-bold sm:text-5xl`}
            >
              Bora deixar seu pet lindo?
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white/85">
              Escolha o dia e o horário e receba a confirmação em minutos.
            </p>
            <SectionLink
              section="leadforge"
              className="mt-8 inline-flex items-center justify-center rounded-2xl bg-amber-400 px-8 py-4 text-lg font-bold text-stone-900 shadow-xl transition-transform hover:scale-[1.03]"
            >
              Agendar pelo WhatsApp
              <ArrowRight className="ml-2 h-5 w-5" />
            </SectionLink>
            <DemoActionNote className="mt-4" />
          </div>
        </section>
      </main>

      <footer className="border-t border-amber-900/10 px-4 py-8 text-center text-sm text-stone-500">
        Vila Pet Spa é uma empresa fictícia, criada para demonstração.
      </footer>

      <DemoLeadForgeCta demo={demo} />
    </div>
  );
}
