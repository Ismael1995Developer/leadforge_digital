"use client";

import { useId, useState } from "react";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import { formatCurrencyValue } from "@backend/lib/currency";
import {
  PREMISSAS_EXEMPLO,
  projetarTrafego,
  type PremissasProjecao,
} from "@backend/lib/campanhas/projecao";

/**
 * Simulador de tráfego pago: o visitante informa as premissas e vê o que elas
 * implicam (cliques, contatos, vendas, custo por contato). Os campos começam
 * com VALORES DE EXEMPLO — não são médias de mercado nem da região, e a tela
 * diz isso. A conta é a de `projetarTrafego`.
 */

const CAMPOS: ReadonlyArray<{
  chave: keyof PremissasProjecao;
  rotulo: string;
  ajuda: string;
  passo: number;
  max: number;
}> = [
  {
    chave: "investimento",
    rotulo: "Investimento mensal em anúncios (R$)",
    ajuda: "Valor pago ao Google e à Meta, separado da gestão.",
    passo: 100,
    max: 10_000_000,
  },
  {
    chave: "cpc",
    rotulo: "Custo por clique estimado (R$)",
    ajuda: "Varia muito com o segmento, a concorrência e a região.",
    passo: 0.1,
    max: 10_000,
  },
  {
    chave: "taxaConversao",
    rotulo: "Cliques que viram contato (%)",
    ajuda: "Depende da página e da oferta.",
    passo: 0.5,
    max: 100,
  },
  {
    chave: "taxaFechamento",
    rotulo: "Contatos que viram venda (%)",
    ajuda: "Depende do atendimento e do tempo de resposta.",
    passo: 1,
    max: 100,
  },
  {
    chave: "ticketMedio",
    rotulo: "Valor médio de cada venda (R$)",
    ajuda: "Quanto entra, em média, por cliente fechado.",
    passo: 50,
    max: 10_000_000,
  },
];

const inteiro = (n: number) => n.toLocaleString("pt-BR");
const reais = (n: number | null) =>
  n === null ? "—" : `R$ ${formatCurrencyValue(n)}`;

export function ProjecaoTrafego({
  deLocal,
}: {
  /** "de Recife", "da Bahia" — usado no aviso de que os números são de exemplo. */
  deLocal: string;
}) {
  const id = useId();
  // O texto digitado é o estado (dá para apagar o campo e digitar de novo);
  // a conta lê o número dele — vazio ou inválido conta como 0.
  const [textos, setTextos] = useState<Record<keyof PremissasProjecao, string>>(
    () =>
      Object.fromEntries(
        Object.entries(PREMISSAS_EXEMPLO).map(([k, v]) => [k, String(v)]),
      ) as Record<keyof PremissasProjecao, string>,
  );
  const premissas = Object.fromEntries(
    Object.entries(textos).map(([k, v]) => [k, Number(v.replace(",", "."))]),
  ) as unknown as PremissasProjecao;
  const projecao = projetarTrafego(premissas);

  const atualizar = (chave: keyof PremissasProjecao, valor: string) => {
    setTextos((atual) => ({ ...atual, [chave]: valor }));
  };

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <form
        className="grid gap-5 sm:grid-cols-2"
        aria-label="Premissas da simulação"
        onSubmit={(e) => e.preventDefault()}
      >
        {CAMPOS.map((campo) => (
          <div
            key={campo.chave}
            className={campo.chave === "investimento" ? "sm:col-span-2" : ""}
          >
            <Label
              htmlFor={`${id}-${campo.chave}`}
              className="mb-2 block text-zinc-900 dark:text-white"
            >
              {campo.rotulo}
            </Label>
            <Input
              id={`${id}-${campo.chave}`}
              type="number"
              inputMode="decimal"
              min={0}
              max={campo.max}
              step={campo.passo}
              value={textos[campo.chave]}
              onChange={(e) => atualizar(campo.chave, e.target.value)}
              aria-describedby={`${id}-${campo.chave}-ajuda`}
            />
            <p
              id={`${id}-${campo.chave}-ajuda`}
              className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400"
            >
              {campo.ajuda}
            </p>
          </div>
        ))}
      </form>

      <div className="rounded-2xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-navy-950">
        <h3 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-white">
          Resultado estimado por mês
        </h3>
        <dl
          className="grid grid-cols-2 gap-4"
          aria-live="polite"
          aria-atomic="true"
        >
          {[
            ["Cliques", inteiro(projecao.cliques)],
            ["Contatos", inteiro(projecao.contatos)],
            ["Vendas", inteiro(projecao.vendas)],
            ["Custo por contato", reais(projecao.custoPorContato)],
            ["Faturamento estimado", reais(projecao.faturamento)],
            [
              "Retorno sobre o investimento",
              projecao.roas === null
                ? "—"
                : `${projecao.roas.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}x`,
            ],
          ].map(([rotulo, valor]) => (
            <div
              key={rotulo}
              className="rounded-lg bg-zinc-50 p-3 dark:bg-white/5"
            >
              <dt className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                {rotulo}
              </dt>
              <dd className="mt-1 text-xl font-bold text-navy-900 dark:text-white">
                {valor}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
          Simulação com os valores que você informou — os campos começam com
          números de exemplo, não com médias de mercado ou {deLocal}. Não é
          promessa de resultado: o custo por clique e as taxas reais só aparecem
          com a campanha no ar.
        </p>
      </div>
    </div>
  );
}
