import { ConsolidatedFinanceView } from "@frontend/components/panel/financeiro/consolidado/ConsolidatedFinanceView";

export const dynamic = "force-dynamic";

/**
 * Visão financeira da empresa (Feature-005). A página não decide acesso:
 * quem protege os números é o guard da API (`requireConsolidatedFinance`) —
 * sem permissão, a tela mostra a recusa. O atalho só aparece no Financeiro
 * do espaço hub, para quem pode vê-la.
 */
export default function ConsolidadoPage() {
  return <ConsolidatedFinanceView />;
}
