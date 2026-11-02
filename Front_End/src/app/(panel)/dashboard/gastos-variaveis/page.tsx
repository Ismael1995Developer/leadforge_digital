import { GastosVariaveisView } from "@frontend/components/panel/financeiro/GastosVariaveisView";

export const dynamic = "force-dynamic";

/**
 * Gastos Variáveis (Feature-007). A página não decide acesso: quem protege é
 * o guard da API (`requireFinance` + `showVariableExpenses`) — fora do espaço
 * que tem o módulo, a tela mostra a recusa. O item do menu só aparece lá.
 */
export default async function GastosVariaveisPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string }>;
}) {
  const { aba } = await searchParams;
  return <GastosVariaveisView initialAba={aba} />;
}
