import localFont from "next/font/local";
import {
  ArrowRight,
  CalendarCheck,
  Check,
  Clock,
  Coffee,
  Crown,
  MapPin,
  Quote,
  Scissors,
  Sparkles,
  Star,
} from "lucide-react";
import type { DemoLandingPage } from "@website/content/demoLandingPages";
import { DemoActionNote, DemoBar, DemoLeadForgeCta } from "./DemoChrome";
import { SectionLink } from "../shared/SectionLink";

// Oswald self-hosted (OFL) pelo mesmo motivo do demo da clínica estética:
// `next/font/google` deixa o `next build` dependente da rede do Google.
const oswald = localFont({
  src: [
    { path: "./fonts/oswald-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/oswald-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/oswald-latin-700-normal.woff2", weight: "700" },
  ],
  style: "normal",
  display: "swap",
});

const cardapio = [
  { nome: "Corte masculino", detalhe: "Tesoura ou máquina", preco: "R$ 50" },
  {
    nome: "Barba completa",
    detalhe: "Toalha quente e navalha",
    preco: "R$ 40",
  },
  { nome: "Corte + barba", detalhe: "O combo da casa", preco: "R$ 80" },
  { nome: "Pigmentação", detalhe: "Barba ou cabelo", preco: "R$ 35" },
  { nome: "Sobrancelha", detalhe: "Na navalha", preco: "R$ 20" },
  { nome: "Corte infantil", detalhe: "Até 12 anos", preco: "R$ 40" },
];

const horariosHoje = [
  { hora: "09:00", livre: false },
  { hora: "10:30", livre: true },
  { hora: "11:15", livre: false },
  { hora: "14:00", livre: true },
  { hora: "15:30", livre: true },
  { hora: "17:45", livre: false },
];

const equipe = [
  { iniciais: "RM", nome: "Rafa Moura", especialidade: "Degradê e navalhado" },
  { iniciais: "JP", nome: "João Pedro", especialidade: "Barba e visagismo" },
  { iniciais: "LC", nome: "Léo Castro", especialidade: "Cortes clássicos" },
];

const planos = [
  {
    nome: "Clube Corte",
    preco: "R$ 99",
    itens: ["Cortes ilimitados", "Agendamento prioritário", "10% em produtos"],
  },
  {
    nome: "Clube Completo",
    preco: "R$ 159",
    itens: [
      "Cortes e barbas ilimitados",
      "Agendamento prioritário",
      "Sobrancelha inclusa",
      "15% em produtos",
    ],
    destaque: true,
  },
];

const depoimentos = [
  {
    nome: "Marcos A.",
    texto:
      "Agendo pelo celular em 30 segundos e nunca espero. O degradê do Rafa é outro nível.",
  },
  {
    nome: "Diego S.",
    texto:
      "Assinei o clube e virou meu ritual da semana. Ambiente top, café e boa conversa.",
  },
  {
    nome: "Paulo R.",
    texto:
      "Levo meu filho junto e os dois saem na régua. Atendimento pontual e caprichado.",
  },
];

const perguntas = [
  {
    pergunta: "Preciso agendar ou posso ir direto?",
    resposta:
      "Atendemos por ordem de chegada quando há horário livre, mas quem agenda tem prioridade.",
  },
  {
    pergunta: "Como funciona o clube de assinatura?",
    resposta:
      "Você paga um valor mensal fixo e usa os serviços do plano quantas vezes quiser no mês.",
  },
  {
    pergunta: "Quais formas de pagamento vocês aceitam?",
    resposta: "Pix, cartão de débito e crédito. O clube é cobrado no cartão.",
  },
];

export function BarbeariaDemo({ demo }: { demo: DemoLandingPage }) {
  return (
    <div className="bg-[#111111] text-zinc-200">
      <div className="sticky top-0 z-50">
        <DemoBar demo={demo} />
        <header className="border-b border-white/10 bg-[#111111]/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
            <SectionLink section="inicio" className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-400/60 text-amber-400">
                <Scissors className="h-5 w-5" />
              </span>
              <span
                className={`${oswald.className} text-xl font-semibold uppercase tracking-wider text-white`}
              >
                Ferro <span className="text-amber-400">&amp;</span> Navalha
              </span>
            </SectionLink>
            <nav className="hidden items-center gap-8 text-sm font-medium uppercase tracking-wider text-zinc-400 md:flex">
              <SectionLink section="servicos" className="hover:text-amber-400">
                Serviços
              </SectionLink>
              <SectionLink section="equipe" className="hover:text-amber-400">
                Equipe
              </SectionLink>
              <SectionLink section="clube" className="hover:text-amber-400">
                Clube
              </SectionLink>
            </nav>
            <SectionLink
              section="agendar"
              className="rounded-md bg-amber-400 px-4 py-2 text-sm font-bold uppercase tracking-wide text-black transition-colors hover:bg-amber-300"
            >
              Agendar
            </SectionLink>
          </div>
        </header>
      </div>

      <main>
        <section
          id="inicio"
          className="relative overflow-hidden px-4 py-20 sm:px-6 lg:py-28"
        >
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_30%,rgba(251,191,36,0.16),transparent_45%)]" />
          <div className="absolute inset-y-0 right-0 hidden w-1/2 bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.03)_0_2px,transparent_2px_14px)] lg:block" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-[1.1fr_0.9fr]">
            <div>
              <p className="flex items-center gap-3 text-sm font-semibold uppercase tracking-[0.3em] text-amber-400">
                <span className="h-px w-10 bg-amber-400" />
                Barbearia clássica · desde a primeira navalha
              </p>
              <h1
                className={`${oswald.className} mt-6 text-6xl font-bold uppercase leading-[0.95] text-white sm:text-7xl lg:text-8xl`}
              >
                Estilo que <br />
                <span className="text-amber-400">se nota.</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-zinc-400">
                Cortes precisos, barba na toalha quente e um ambiente feito para
                você desacelerar. Agende em segundos e chegue na hora certa, sem
                fila.
              </p>
              <div className="mt-9 flex flex-col gap-3 sm:flex-row">
                <SectionLink
                  section="agendar"
                  className="inline-flex items-center justify-center rounded-md bg-amber-400 px-7 py-4 font-bold uppercase tracking-wide text-black shadow-lg shadow-amber-400/20 transition-colors hover:bg-amber-300"
                >
                  Agendar horário
                  <ArrowRight className="ml-2 h-5 w-5" />
                </SectionLink>
                <SectionLink
                  section="servicos"
                  className="inline-flex items-center justify-center rounded-md border border-white/20 px-7 py-4 font-bold uppercase tracking-wide text-white transition-colors hover:border-amber-400 hover:text-amber-400"
                >
                  Ver serviços
                </SectionLink>
              </div>
            </div>

            <div className="relative mx-auto w-full max-w-sm">
              <div className="rounded-2xl border border-white/10 bg-zinc-900/80 p-6 shadow-2xl">
                <div className="flex items-center justify-between">
                  <p
                    className={`${oswald.className} text-lg font-semibold uppercase tracking-wider text-white`}
                  >
                    Horários de hoje
                  </p>
                  <CalendarCheck className="h-5 w-5 text-amber-400" />
                </div>
                <ul className="mt-5 grid grid-cols-3 gap-2 text-center text-sm font-semibold">
                  {horariosHoje.map(({ hora, livre }) => (
                    <li
                      key={hora}
                      className={`rounded-md py-2 ${
                        livre
                          ? "border border-amber-400/60 text-amber-400"
                          : "bg-white/5 text-zinc-600 line-through"
                      }`}
                    >
                      {hora}
                    </li>
                  ))}
                </ul>
                <div className="mt-6 flex items-center gap-3 rounded-xl bg-white/5 p-4">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400 font-bold text-black">
                    RM
                  </span>
                  <div className="text-sm">
                    <p className="font-semibold text-white">Corte + barba</p>
                    <p className="text-zinc-400">com Rafa · 50 min</p>
                  </div>
                </div>
              </div>
              <div className="absolute -bottom-6 -left-6 flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-bold text-black shadow-xl">
                <Coffee className="h-4 w-4" />
                Café e cerveja cortesia
              </div>
            </div>
          </div>
        </section>

        <section className="border-y border-white/10 bg-zinc-900/60 px-4 py-6 sm:px-6">
          <ul className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-10 gap-y-3 text-sm font-semibold uppercase tracking-wider text-zinc-400">
            <li className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-400" />
              Seg a sáb, 9h às 20h
            </li>
            <li className="flex items-center gap-2">
              <CalendarCheck className="h-4 w-4 text-amber-400" />
              Agendamento online
            </li>
            <li className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-amber-400" />
              Estacionamento próprio
            </li>
          </ul>
        </section>

        <section id="servicos" className="px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-4xl">
            <div className="text-center">
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-amber-400">
                Cardápio
              </p>
              <h2
                className={`${oswald.className} mt-3 text-5xl font-bold uppercase text-white`}
              >
                Serviços da casa
              </h2>
            </div>
            <ul className="mt-14 grid gap-x-12 gap-y-8 md:grid-cols-2">
              {cardapio.map((item) => (
                <li key={item.nome}>
                  <div className="flex items-baseline gap-3">
                    <span
                      className={`${oswald.className} text-xl font-semibold uppercase tracking-wide text-white`}
                    >
                      {item.nome}
                    </span>
                    <span className="flex-grow border-b border-dashed border-white/20" />
                    <span
                      className={`${oswald.className} text-xl font-semibold text-amber-400`}
                    >
                      {item.preco}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-zinc-500">{item.detalhe}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="equipe" className="bg-zinc-900/60 px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <h2
              className={`${oswald.className} text-center text-5xl font-bold uppercase text-white`}
            >
              Nossos barbeiros
            </h2>
            <div className="mt-14 grid gap-6 sm:grid-cols-3">
              {equipe.map((b) => (
                <article
                  key={b.nome}
                  className="group rounded-2xl border border-white/10 bg-[#111111] p-8 text-center transition-colors hover:border-amber-400/60"
                >
                  <span
                    className={`${oswald.className} mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-amber-600 text-3xl font-bold text-black`}
                  >
                    {b.iniciais}
                  </span>
                  <h3
                    className={`${oswald.className} mt-6 text-2xl font-semibold uppercase tracking-wide text-white`}
                  >
                    {b.nome}
                  </h3>
                  <p className="mt-1 text-sm text-zinc-400">
                    {b.especialidade}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="clube" className="px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-5xl">
            <div className="text-center">
              <p className="text-sm font-semibold uppercase tracking-[0.3em] text-amber-400">
                Assinatura mensal
              </p>
              <h2
                className={`${oswald.className} mt-3 text-5xl font-bold uppercase text-white`}
              >
                Clube Ferro &amp; Navalha
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-zinc-400">
                Fique sempre alinhado pagando um valor fixo por mês.
              </p>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-2">
              {planos.map((p) => (
                <article
                  key={p.nome}
                  className={`relative rounded-2xl p-8 ${
                    p.destaque
                      ? "bg-amber-400 text-black shadow-2xl shadow-amber-400/20"
                      : "border border-white/10 bg-zinc-900"
                  }`}
                >
                  {p.destaque && (
                    <span className="absolute -top-3 right-6 inline-flex items-center gap-1 rounded-full bg-black px-3 py-1 text-xs font-bold uppercase text-amber-400">
                      <Crown className="h-3 w-3" />
                      Mais escolhido
                    </span>
                  )}
                  <h3
                    className={`${oswald.className} text-2xl font-semibold uppercase tracking-wide ${
                      p.destaque ? "text-black" : "text-white"
                    }`}
                  >
                    {p.nome}
                  </h3>
                  <p className={`${oswald.className} mt-4 text-5xl font-bold`}>
                    {p.preco}
                    <span className="text-base font-medium opacity-70">
                      /mês
                    </span>
                  </p>
                  <ul className="mt-6 space-y-3 text-sm">
                    {p.itens.map((item) => (
                      <li key={item} className="flex items-center gap-2">
                        <Check
                          className={`h-4 w-4 ${
                            p.destaque ? "text-black" : "text-amber-400"
                          }`}
                        />
                        {item}
                      </li>
                    ))}
                  </ul>
                  <SectionLink
                    section="agendar"
                    className={`mt-8 block rounded-md py-3 text-center font-bold uppercase tracking-wide transition-colors ${
                      p.destaque
                        ? "bg-black text-amber-400 hover:bg-zinc-800"
                        : "border border-amber-400 text-amber-400 hover:bg-amber-400 hover:text-black"
                    }`}
                  >
                    Quero assinar
                  </SectionLink>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-zinc-900/60 px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-7xl">
            <div className="text-center">
              <h2
                className={`${oswald.className} text-5xl font-bold uppercase text-white`}
              >
                Palavra de cliente
              </h2>
              <p className="mt-2 text-sm text-zinc-500">
                Depoimentos de exemplo desta página demonstrativa.
              </p>
            </div>
            <div className="mt-14 grid gap-6 md:grid-cols-3">
              {depoimentos.map((d) => (
                <figure
                  key={d.nome}
                  className="rounded-2xl border border-white/10 bg-[#111111] p-8"
                >
                  <Quote className="h-8 w-8 text-amber-400" />
                  <blockquote className="mt-4 leading-relaxed text-zinc-300">
                    {d.texto}
                  </blockquote>
                  <figcaption
                    className={`${oswald.className} mt-6 text-lg font-semibold uppercase tracking-wide text-white`}
                  >
                    {d.nome}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        <section className="px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-3xl">
            <h2
              className={`${oswald.className} text-center text-5xl font-bold uppercase text-white`}
            >
              Dúvidas
            </h2>
            <div className="mt-12 divide-y divide-white/10 border-y border-white/10">
              {perguntas.map((q) => (
                <details key={q.pergunta} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-white">
                    {q.pergunta}
                    <span className="ml-4 text-2xl text-amber-400 transition-transform group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 leading-relaxed text-zinc-400">
                    {q.resposta}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section id="agendar" className="px-4 pb-24 sm:px-6">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-2xl border border-amber-400/40 bg-gradient-to-br from-zinc-900 to-black p-10 text-center sm:p-14">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(251,191,36,0.18),transparent_60%)]" />
            <div className="relative">
              <div className="flex justify-center gap-1 text-amber-400">
                <Sparkles className="h-6 w-6" />
                <Star className="h-6 w-6 fill-amber-400" />
                <Sparkles className="h-6 w-6" />
              </div>
              <h2
                className={`${oswald.className} mt-5 text-5xl font-bold uppercase text-white sm:text-6xl`}
              >
                Sua cadeira está esperando
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-lg text-zinc-400">
                Escolha o barbeiro, o serviço e o horário. Sem fila, sem espera.
              </p>
              <SectionLink
                section="leadforge"
                className="mt-8 inline-flex items-center justify-center rounded-md bg-amber-400 px-8 py-4 text-lg font-bold uppercase tracking-wide text-black transition-colors hover:bg-amber-300"
              >
                Agendar pelo WhatsApp
                <ArrowRight className="ml-2 h-5 w-5" />
              </SectionLink>
              <DemoActionNote className="mt-4 text-zinc-300" />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 px-4 py-8 text-center text-sm text-zinc-500">
        Ferro &amp; Navalha Barbearia é uma empresa fictícia, criada para
        demonstração.
      </footer>

      <DemoLeadForgeCta demo={demo} />
    </div>
  );
}
