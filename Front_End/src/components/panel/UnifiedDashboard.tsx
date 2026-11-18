"use client";

import Link from "next/link";
import { ArrowRight, LayoutDashboard } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import type { SpaceConfig, SpaceId } from "@backend/lib/spaces/config";
import { useWhatsAppSummary } from "./whatsapp/WhatsAppProvider";
import { AtendimentoStats } from "./whatsapp/AtendimentoStats";
import { MeuDia } from "./MeuDia";
import { Dashboard } from "./Dashboard";
import { FinanceDashboard } from "./financeiro/FinanceDashboard";
import { PrecificaDashboard } from "./precifica/PrecificaDashboard";
import { ComercialDashboardKpis } from "./dashboard/ComercialDashboardKpis";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { GoalsMonthSection } from "./metas/GoalsMonthSection";
import { useGoalsOverview } from "./metas/useGoalsOverview";
import { SaasResumoView } from "./saas/SaasResumoView";

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-navy-100/40">
      {children}
    </h2>
  );
}

/**
 * Dashboard único do painel — reúne resumo do dia, atendimento WhatsApp e
 * indicadores comerciais/financeiros num só lugar (antes eram 2 páginas de
 * menu quase iguais: "Meu Dia" em /dashboard e "Dashboard" em
 * /dashboard/visao-geral). Cada bloco é o mesmo widget já usado em produção,
 * só sem o próprio cabeçalho/padding de página (`embedded`) — nenhuma lógica
 * de dado nova, só composição.
 */
export function UnifiedDashboard({
  space,
  userName,
  showSaasSummary = false,
}: {
  space: SpaceConfig;
  userName: string;
  /** Master com 2FA no espaço da agência (decidido no servidor pela página). */
  showSaasSummary?: boolean;
}) {
  const { accountIds } = useWhatsAppSummary();
  const hasWhatsApp = accountIds.includes(space.id as SpaceId);
  // Uma requisição só alimenta o Meu Dia e a seção de metas.
  const goals = useGoalsOverview();

  return (
    <PanelPage className="space-y-10">
      <div className="flex items-center gap-3">
        <LayoutDashboard className={`h-6 w-6 ${space.accent.text}`} />
        <div>
          <h1 className="text-2xl font-bold text-white">Dashboard</h1>
          <p className="text-sm text-navy-100/50">
            Bom trabalho, {userName} — aqui está o resumo da operação.
          </p>
        </div>
      </div>

      <section>
        <SectionTitle>Resumo do dia</SectionTitle>
        <MeuDia
          space={space}
          userName={userName}
          goals={goals?.goals}
          embedded
        />
      </section>

      <GoalsMonthSection overview={goals} />

      {showSaasSummary && (
        <section>
          <SectionTitle>SaaS · Organizações</SectionTitle>
          <SaasResumoView compact />
        </section>
      )}

      {space.showCrm && (
        <section>
          <SectionTitle>Comercial · Funil de leads</SectionTitle>
          <ComercialDashboardKpis />
        </section>
      )}

      {hasWhatsApp && (
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-navy-100/40">
              <FaWhatsapp className="h-4 w-4 text-emerald-400" />
              Atendimento WhatsApp
            </h2>
            <Link
              href="/dashboard/atendimento"
              className="flex items-center gap-1 text-xs font-medium text-navy-100/60 transition-colors hover:text-white"
            >
              Ver conversas
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <AtendimentoStats account={space.id as SpaceId} />
        </section>
      )}

      <section>
        <SectionTitle>
          {space.showFinanceDashboard ? "Financeiro" : "Comercial"}
        </SectionTitle>
        {space.showFinanceDashboard ? (
          <FinanceDashboard space={space} embedded />
        ) : (
          <Dashboard space={space} embedded />
        )}
      </section>

      {space.showCommercial && (
        <section>
          <SectionTitle>Precificação</SectionTitle>
          <PrecificaDashboard />
        </section>
      )}
    </PanelPage>
  );
}
