import { LockKeyhole, ShieldCheck, Users, FileLock2 } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import type { PublicOffer } from "@backend/lib/saas-catalog/public-offer";
import { FlowPlanosPreco } from "./FlowPlanosPreco";
import {
  FLOW_PASSOS,
  FLOW_PLANOS,
  FLOW_PLANOS_NOTA,
  FLOW_PUBLICO,
  FLOW_SEGURANCA,
} from "@website/content/leadforge-flow";

/** Como funciona: linha do tempo numerada, sem prometer prazo. */
export function FlowPassos() {
  return (
    <Section background="default" id="como-funciona">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            Como funciona
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            Do primeiro contato à equipe usando o produto, em quatro passos.
          </p>
        </div>
        <ol className="mt-12 grid gap-8 md:grid-cols-2 lg:grid-cols-4 lg:gap-6">
          {FLOW_PASSOS.map((passo, i) => (
            <li key={passo.titulo} className="relative">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-navy-900 text-lg font-extrabold text-white ring-4 ring-cyan-100">
                {i + 1}
              </span>
              <h3 className="mt-5 text-lg font-bold text-navy-950">
                {passo.titulo}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-700">
                {passo.texto}
              </p>
            </li>
          ))}
        </ol>
      </Container>
    </Section>
  );
}

/** Para quem é indicado. */
export function FlowPublico() {
  return (
    <Section background="muted" id="para-quem">
      <Container>
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
              Para quem o LeadForge Flow é indicado
            </h2>
            <p className="mt-4 text-lg leading-relaxed text-slate-700">
              É pensado para quem vende por relacionamento e precisa de ordem
              sem montar uma estrutura pesada.
            </p>
          </div>
          <ul className="space-y-4">
            {FLOW_PUBLICO.map((item) => (
              <li
                key={item.titulo}
                className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-5"
              >
                <span
                  aria-hidden="true"
                  className="mt-1 inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-cyan-100 text-cyan-800"
                >
                  <Users className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-navy-950">{item.titulo}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">
                    {item.texto}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </Section>
  );
}

/** Planos Free, Plus e Premium, sem valor, cota ou condição comercial (D6). */
export function FlowPlanos({ oferta }: { oferta?: PublicOffer | null }) {
  // Com oferta comercial publicada, mostra os valores; sem ela, a estrutura.
  if (oferta) return <FlowPlanosPreco oferta={oferta} />;
  return (
    <Section background="default" id="planos">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            Estrutura de planos
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            O produto terá três níveis. Valores, limites e condições ainda não
            foram definidos, por isso não aparecem aqui.
          </p>
        </div>
        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {FLOW_PLANOS.map((plano) => (
            <li
              key={plano.nome}
              className="flex flex-col rounded-2xl border border-slate-200 bg-slate-50 p-7"
            >
              <h3 className="text-2xl font-extrabold text-navy-950">
                {plano.nome}
              </h3>
              <p className="mt-1 text-sm font-semibold text-cyan-800">
                {plano.para}
              </p>
              <p className="mt-4 text-sm leading-relaxed text-slate-700">
                {plano.texto}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950">
          {FLOW_PLANOS_NOTA}
        </p>
      </Container>
    </Section>
  );
}

const ICONES_SEG = [ShieldCheck, LockKeyhole, Users, FileLock2] as const;

/** Segurança e privacidade, sem promessa absoluta. */
export function FlowSeguranca() {
  return (
    <Section background="dark" id="seguranca">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Segurança, privacidade e controle de acesso
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-navy-100/85">
            Dados comerciais são sensíveis. Estas são as práticas que o produto
            adota hoje.
          </p>
        </div>
        <ul className="mt-10 grid gap-5 sm:grid-cols-2">
          {FLOW_SEGURANCA.map((ponto, i) => {
            const Icone = ICONES_SEG[i % ICONES_SEG.length];
            return (
              <li
                key={ponto.titulo}
                className="flex gap-4 rounded-2xl border border-white/15 bg-white/[0.06] p-6"
              >
                <Icone
                  aria-hidden="true"
                  className="mt-0.5 h-6 w-6 flex-shrink-0 text-cyan-300"
                />
                <div>
                  <h3 className="font-bold text-white">{ponto.titulo}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-navy-100/85">
                    {ponto.texto}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </Container>
    </Section>
  );
}
