import { Check } from "lucide-react";
import { Container } from "@website/components/ui/Container";
import { Section } from "@website/components/ui/Section";
import type {
  PublicOffer,
  PublicOfferPackage,
} from "@backend/lib/saas-catalog/public-offer";

function brl(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function amountText(amount: number, unit: string | null): string {
  const n = amount.toLocaleString("pt-BR");
  return unit ? `${n} ${unit}` : n;
}

function Preco({ pacote }: { pacote: PublicOfferPackage }) {
  if (pacote.monthlyCents === null) {
    return <p className="mt-4 text-3xl font-extrabold text-navy-950">Grátis</p>;
  }
  return (
    <div className="mt-4">
      <p className="text-3xl font-extrabold text-navy-950">
        {brl(pacote.monthlyCents)}
        <span className="text-base font-semibold text-slate-600">/mês</span>
      </p>
      {pacote.yearlyCents !== null ? (
        <p className="mt-1 text-sm text-slate-600">
          ou {brl(pacote.yearlyCents)} por ano
        </p>
      ) : null}
    </div>
  );
}

/**
 * Planos com valor, vindos da oferta PUBLICADA (`getPublicOffer`): a mesma
 * fonte do Flow e do checkout. Nada aqui é digitado à mão (Feature-022.3).
 */
export function FlowPlanosPreco({ oferta }: { oferta: PublicOffer }) {
  return (
    <Section background="default" id="planos">
      <Container>
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold tracking-tight text-navy-950 sm:text-4xl">
            Planos e valores
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-slate-700">
            Escolha o plano dentro do Flow, depois do cadastro. Quem já assina
            mantém as condições contratadas.
          </p>
        </div>
        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {oferta.packages.map((pacote) => (
            <li
              key={pacote.code}
              className="flex flex-col rounded-2xl border border-slate-200 bg-slate-50 p-7"
            >
              <h3 className="text-2xl font-extrabold text-navy-950">
                {pacote.label}
              </h3>
              <Preco pacote={pacote} />
              <ul className="mt-5 space-y-3 text-sm text-slate-700">
                {pacote.modules.map((modulo) => (
                  <li key={modulo.label} className="flex gap-2">
                    <Check
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-cyan-700"
                    />
                    <span>
                      {modulo.label}
                      {modulo.planned ? " (em breve)" : ""}
                      {!modulo.write ? " (somente leitura)" : ""}
                      {modulo.limits.length ? (
                        <span className="block text-slate-600">
                          {modulo.limits
                            .map(
                              (l) =>
                                `${l.label}: ${amountText(l.amount, l.unit)}`,
                            )
                            .join(" · ")}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm leading-relaxed text-slate-600">
          Valores em reais. A nota fiscal é emitida pela LeadForge conforme a
          legislação aplicável.
        </p>
      </Container>
    </Section>
  );
}
