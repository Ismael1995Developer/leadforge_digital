import type { FunnelRecommendation } from "@backend/lib/goals/funnel";
import { formatPercent } from "@frontend/components/panel/configuracoes/metas/goal-format";

/**
 * Bloco de recomendação do funil reverso (GOALS.8). Só contagem de vendas —
 * ticket em R$ ainda sem fonte confiável.
 */
export function FunnelHint({ funnel }: { funnel: FunnelRecommendation }) {
  const { result, samples, remainingSales } = funnel;
  const windowLabel = `últimos ${samples.window.days} dias`;

  if (result.reason === "INSUFFICIENT_SAMPLE") {
    return (
      <aside
        aria-label="Funil reverso"
        className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-navy-100/70"
      >
        <p className="font-medium text-white">Funil reverso</p>
        <p className="mt-1">
          Dados insuficientes para projeção ({windowLabel}: amostra abaixo do
          mínimo de 20/5).
        </p>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Funil reverso"
      className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-navy-100/80"
    >
      <p className="font-medium text-white">
        Para atingir a meta neste mês (~{remainingSales}{" "}
        {remainingSales === 1 ? "venda" : "vendas"}):
      </p>
      <ul className="mt-2 list-inside list-disc space-y-1">
        {result.requiredSales != null && (
          <li>
            <strong className="text-white">{result.requiredSales}</strong>{" "}
            vendas
          </li>
        )}
        {result.requiredProposals != null && (
          <li>
            <strong className="text-white">{result.requiredProposals}</strong>{" "}
            negócios com proposta
          </li>
        )}
        {result.requiredLeads != null && (
          <li>
            <strong className="text-white">{result.requiredLeads}</strong> leads
          </li>
        )}
      </ul>
      <p className="mt-3 text-[11px] text-navy-100/45">
        Janela {windowLabel} · proposta→venda{" "}
        {formatPercent(result.proposalToSaleBps)} (n=
        {samples.proposalToSale.numerator}/{samples.proposalToSale.denominator})
        · lead→proposta {formatPercent(result.leadToProposalBps)} (n=
        {samples.leadToProposal.numerator}/{samples.leadToProposal.denominator})
        · por negócio, sem self-service na taxa proposta→venda
      </p>
      <p className="mt-1 text-[11px] text-navy-100/40">
        Ticket médio ainda sem fonte confiável — meta em R$ não vira vendas.
      </p>
    </aside>
  );
}
