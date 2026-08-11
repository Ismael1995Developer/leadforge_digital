import { auth } from "@/auth";
import { redirect } from "next/navigation";
import {
  Bell,
  Building2,
  CalendarDays,
  Calculator,
  FileText,
  History,
  Inbox,
  ListChecks,
  Plug,
  Settings,
  Tags,
  Target,
  ThumbsDown,
  TrendingDown,
  Trophy,
  Users,
  Workflow,
  Zap,
} from "lucide-react";
import { getActiveSpace } from "@/lib/spaces/server";
import { PrecificaSettings } from "@/components/panel/configuracoes/precifica/PrecificaSettings";
import { HistoricoVersoesSettings } from "@/components/panel/configuracoes/HistoricoVersoesSettings";
import { HistoricoPrecosSettings } from "@/components/panel/configuracoes/HistoricoPrecosSettings";
import { WhatsAppSettings } from "@/components/panel/configuracoes/WhatsAppSettings";
import { QuickRepliesSettings } from "@/components/panel/configuracoes/QuickRepliesSettings";
import { DepartmentsSettings } from "@/components/panel/configuracoes/DepartmentsSettings";
import { WaFlowsSettings } from "@/components/panel/configuracoes/WaFlowsSettings";
import { EmpresaSettings } from "@/components/panel/configuracoes/EmpresaSettings";
import { N8nSettings } from "@/components/panel/configuracoes/N8nSettings";
import { DatasComemorativasSettings } from "@/components/panel/configuracoes/DatasComemorativasSettings";
import { LembretesEditorialSettings } from "@/components/panel/configuracoes/LembretesEditorialSettings";
import { ContractTemplatesSettings } from "@/components/panel/configuracoes/ContractTemplatesSettings";
import { ContractClausesSettings } from "@/components/panel/configuracoes/ContractClausesSettings";
import { TeamRolesSettings } from "@/components/panel/configuracoes/TeamRolesSettings";
import { ActivityTemplatesSettings } from "@/components/panel/configuracoes/ActivityTemplatesSettings";
import { CrmPipelinesSettings } from "@/components/panel/configuracoes/CrmPipelinesSettings";
import { CrmCatalogSettings } from "@/components/panel/configuracoes/CrmCatalogSettings";
import { CrmGoalsSettings } from "@/components/panel/configuracoes/CrmGoalsSettings";

export const dynamic = "force-dynamic";

/** Configurações do sistema (admin). Hoje: Integrações → WhatsApp. */
export default async function ConfiguracoesPage() {
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (role !== "admin") redirect("/dashboard");

  const space = await getActiveSpace();

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <Settings className="h-6 w-6 text-navy-100/70" />
          <h1 className="text-2xl font-bold text-white">Configurações</h1>
        </div>
        <p className="ml-9 text-sm text-navy-100/50">
          Integrações e ajustes do sistema.
        </p>
      </div>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <Calculator className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">Precificação</h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Fundação financeira da calculadora de preços: parâmetros do espaço
          atual (margem, impostos, reserva, horas produtivas) e SLA — cada
          espaço é independente, um não interfere no outro. Categoria, área
          técnica e complexidade são selecionadas na criação do serviço; o custo
          por hora é calculado automaticamente a partir das contas a pagar
          recorrentes lançadas no Financeiro do espaço.
        </p>
        <PrecificaSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <History className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Histórico de preços de serviços
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Cada mudança real de preço (manual ou pelo recálculo automático) grava
          uma versão congelada — propostas e contratos já emitidos preservam o
          preço que valia no momento (§8-10).
        </p>
        <HistoricoPrecosSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <History className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Histórico de versões de propostas
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Cada mudança relevante numa proposta (itens, desconto, novo cálculo)
          grava uma versão congelada — propostas antigas preservam os parâmetros
          usados no momento (§24).
        </p>
        <HistoricoVersoesSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Building2 className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">Dados da empresa</h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Telefone, e-mail e cidade exibidos na proposta comercial.
        </p>
        <EmpresaSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <FileText className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Modelos de contrato
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Edite o modelo padrão do contrato de prestação de serviços. Use
          variáveis como{" "}
          <code className="text-navy-100/70">{"{{CONTRATANTE_NOME}}"}</code> —
          elas serão substituídas automaticamente pelos dados do cliente e da
          proposta ao gerar cada contrato.
        </p>
        <ContractTemplatesSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <FileText className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Cláusulas contratuais por serviço
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Cláusulas específicas atribuídas a serviços do catálogo. Quando a
          proposta aceita inclui um desses serviços (direto ou dentro de um
          combo), a cláusula entra automaticamente no texto do contrato gerado —
          sem duplicar se dois serviços da mesma proposta compartilharem a mesma
          cláusula.
        </p>
        <ContractClausesSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Users className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Funções da equipe
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Catálogo de funções (Designer, Gestor de Tráfego...) que resolvem pra
          uma pessoa por vez. Atividades geradas automaticamente podem apontar
          pra uma função em vez de uma pessoa — trocar quem exerce a função não
          exige tocar em nenhuma tarefa já gerada.
        </p>
        <TeamRolesSettings />
      </section>

      {space.showCrm && (
        <>
          <section className="mt-8">
            <div className="mb-3 flex items-center gap-2">
              <Target className="h-4 w-4 text-orange-300" />
              <h2 className="text-sm font-semibold text-white">
                CRM · Pipelines
              </h2>
            </div>
            <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
              Funis e etapas do Kanban de negócios. Mais de um pipeline pode
              existir por espaço (ex.: Comercial, Sites, Tráfego) — cada um com
              suas próprias etapas, cores e ordem.
            </p>
            <CrmPipelinesSettings />
          </section>

          <section className="mt-8">
            <div className="mb-3 flex items-center gap-2">
              <Tags className="h-4 w-4 text-orange-300" />
              <h2 className="text-sm font-semibold text-white">CRM · Tags</h2>
            </div>
            <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
              Classificação livre de negócios (ex.: Prioridade, Indicação).
              Usadas no formulário do negócio e exibidas no card do Kanban.
            </p>
            <CrmCatalogSettings
              kind="TAG"
              emptyHint="Nenhuma tag cadastrada ainda."
            />
          </section>

          <section className="mt-8">
            <div className="mb-3 flex items-center gap-2">
              <ThumbsDown className="h-4 w-4 text-orange-300" />
              <h2 className="text-sm font-semibold text-white">
                CRM · Objeções
              </h2>
            </div>
            <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
              Objeção principal registrada no negócio (ex.: Preço, Sem
              orçamento). Uma por negócio — o histórico de mudanças fica na
              timeline (aba &ldquo;Histórico&rdquo;).
            </p>
            <CrmCatalogSettings
              kind="OBJECTION"
              emptyHint="Nenhuma objeção cadastrada ainda."
            />
          </section>

          <section className="mt-8">
            <div className="mb-3 flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-orange-300" />
              <h2 className="text-sm font-semibold text-white">
                CRM · Motivos de perda
              </h2>
            </div>
            <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
              Exigido ao marcar um negócio como perdido. Excluir um motivo em
              uso é bloqueado até os negócios serem atualizados.
            </p>
            <CrmCatalogSettings
              kind="LOSS_REASON"
              emptyHint="Nenhum motivo de perda cadastrado ainda."
            />
          </section>

          <section className="mt-8">
            <div className="mb-3 flex items-center gap-2">
              <Trophy className="h-4 w-4 text-orange-300" />
              <h2 className="text-sm font-semibold text-white">
                CRM · Metas comerciais
              </h2>
            </div>
            <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
              Meta de receita e/ou negócios ganhos por mês — do time inteiro ou
              por vendedor. Acompanhamento em CRM &rsaquo; Visão geral.
            </p>
            <CrmGoalsSettings />
          </section>
        </>
      )}

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-orange-300" />
          <h2 className="text-sm font-semibold text-white">
            Modelo de execução por serviço
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Atividades que são geradas automaticamente como tarefas quando o
          cliente assina o contrato deste serviço — com prazo relativo ao início
          do contrato (D+N), função responsável, dependência entre atividades,
          SLA e tipo de aprovação.
        </p>
        <ActivityTemplatesSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-pink-300" />
          <h2 className="text-sm font-semibold text-white">
            Datas comemorativas
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Datas extras que aparecem no calendário editorial de todos os clientes
          (além das 24 padrão do Brasil). Adicione manualmente ou importe uma
          planilha Excel/CSV com colunas &quot;nome&quot; e &quot;dia&quot;
          (formato MM-DD).
        </p>
        <DatasComemorativasSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Bell className="h-4 w-4 text-pink-300" />
          <h2 className="text-sm font-semibold text-white">
            Lembretes do calendário editorial
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Liga/desliga, horário e antecedência do aviso por e-mail sobre posts e
          reuniões agendados. Disparado pelo cron{" "}
          <code className="text-navy-100/70">
            /api/cron/lembretes-editorial
          </code>{" "}
          (ver docs/n8n) — precisa estar configurado no N8N pra funcionar.
        </p>
        <LembretesEditorialSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Plug className="h-4 w-4 text-emerald-300" />
          <h2 className="text-sm font-semibold text-white">
            Integrações · WhatsApp
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Conecte um número por espaço lendo o QR code. Use números dedicados ao
          atendimento — a conexão é não-oficial e tem risco de bloqueio. A API
          oficial (Cloud) entra numa fase seguinte.
        </p>
        <WhatsAppSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Workflow className="h-4 w-4 text-cyan-300" />
          <h2 className="text-sm font-semibold text-white">Integração · n8n</h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Cadastre a URL e a API key do n8n para listar workflows, acompanhar
          execuções e diagnosticar a conexão da aba Automações.
        </p>
        <N8nSettings />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-300" />
          <h2 className="text-sm font-semibold text-white">
            Atalhos de mensagem rápida
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Respostas prontas usadas no chat, específicas deste espaço. Para
          gerenciar outro espaço, troque no seletor de espaço (topo do menu).
        </p>
        <QuickRepliesSettings space={space.id} spaceName={space.name} />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Inbox className="h-4 w-4 text-cyan-300" />
          <h2 className="text-sm font-semibold text-white">Departamentos</h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          As filas de atendimento deste espaço — o mesmo campo usado no filtro
          &ldquo;fila&rdquo; e no seletor de departamento da conversa. Arquivar
          preserva o histórico das conversas já classificadas nele.
        </p>
        <DepartmentsSettings space={space.id} spaceName={space.name} />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2">
          <Workflow className="h-4 w-4 text-cyan-300" />
          <h2 className="text-sm font-semibold text-white">
            Fluxos automáticos
          </h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          Sequência de mensagens enviada automaticamente quando alguém fala pela
          primeira vez com este número. Só um fluxo pode ficar ativo por vez
          neste espaço.
        </p>
        <WaFlowsSettings space={space.id} spaceName={space.name} />
      </section>
    </div>
  );
}
