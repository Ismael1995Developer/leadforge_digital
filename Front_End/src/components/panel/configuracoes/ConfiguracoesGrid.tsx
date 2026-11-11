"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bell,
  Building2,
  CalendarDays,
  Calculator,
  Clock,
  FileText,
  FolderKanban,
  History,
  Inbox,
  Layers,
  ListChecks,
  ListOrdered,
  Mail,
  Mails,
  Network,
  Plug,
  ShieldAlert,
  ShieldCheck,
  Tags,
  Target,
  ThumbsDown,
  TrendingDown,
  Trophy,
  UserCircle,
  UserCog,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { projectsLabel, type SpaceConfig } from "@backend/lib/spaces/config";
import { getTicketForm } from "@backend/lib/tickets/form-config";
import { PrecificaSettings } from "./precifica/PrecificaSettings";
import { HistoricoVersoesSettings } from "./HistoricoVersoesSettings";
import { HistoricoPrecosSettings } from "./HistoricoPrecosSettings";
import { WhatsAppSettings } from "./WhatsAppSettings";
import { TelegramSettings } from "./TelegramSettings";
import { QuickRepliesSettings } from "./QuickRepliesSettings";
import { DepartmentsSettings } from "./DepartmentsSettings";
import { WaFlowsSettings } from "./WaFlowsSettings";
import { EmpresaSettings } from "./EmpresaSettings";
import { EmpresaHorarioSettings } from "./EmpresaHorarioSettings";
import { N8nSettings } from "./N8nSettings";
import { ProvedoresSettings } from "./provedores/ProvedoresSettings";
import { DatasComemorativasSettings } from "./DatasComemorativasSettings";
import { LembretesEditorialSettings } from "./LembretesEditorialSettings";
import { ContractTemplatesSettings } from "./ContractTemplatesSettings";
import { ContractClausesSettings } from "./ContractClausesSettings";
import { TeamRolesSettings } from "./TeamRolesSettings";
import { ActivityTemplatesSettings } from "./ActivityTemplatesSettings";
import { CrmPipelinesSettings } from "./CrmPipelinesSettings";
import { CrmCatalogSettings } from "./CrmCatalogSettings";
import { CrmGoalsSettings } from "./CrmGoalsSettings";
import { GoalsSettings } from "./metas/GoalsSettings";
import { availableGoalMetrics } from "@backend/lib/goals/metrics-meta";
import { ProjectTemplatesSettings } from "./ProjectTemplatesSettings";
import { EmailTesteSettings } from "./EmailTesteSettings";
import { EmailsSettings } from "./EmailsSettings";
import { TicketsAprovacaoSettings } from "./TicketsAprovacaoSettings";
import { TicketsAvisosSettings } from "./TicketsAvisosSettings";
import { ClosureAutoSettings } from "./ClosureAutoSettings";
import { TicketsSlaSettings } from "./TicketsSlaSettings";

interface Feature {
  key: string;
  icon: LucideIcon;
  iconColor: string;
  title: string;
  description: string;
  visible?: boolean;
  /** Feature com painel próprio (ex.: 2FA, gestão de usuários): navega pra
   *  rota dedicada em vez de abrir inline — evita duplicar a mesma tela em
   *  dois lugares. Mutuamente exclusivo com `render`. */
  href?: string;
  render?: () => React.ReactNode;
}

/**
 * Grade de ícones em vez de rolagem única: cada feature só monta seu
 * componente (fetch incluso) quando o usuário abre ela — evita 20 painéis
 * buscando dados ao mesmo tempo no load da página, além de resolver o
 * scroll quase infinito. Ordem preserva a sequência original da página.
 *
 * "Conta" e "Usuários" ficam fora desta lista (que é toda exclusiva de
 * admin) — ver `ConfiguracoesGrid` abaixo, que as acrescenta condicionado a
 * `isAdmin` pra poderem aparecer pra qualquer usuário logado.
 */
function buildAdminFeatures(space: SpaceConfig): Feature[] {
  return [
    {
      key: "emails",
      icon: Mails,
      iconColor: "text-sky-300",
      title: "E-mails",
      description:
        "CCs por evento de e-mail neste Space. O destinatário principal continua sendo definido pela regra de negócio; eventos reservados aparecem só para referência.",
      render: () => <EmailsSettings space={space} />,
    },
    {
      key: "email-teste",
      icon: Mail,
      iconColor: "text-sky-300",
      title: "Teste de e-mail",
      description:
        "Envia uma mensagem de teste para confirmar que o servidor de e-mail está funcionando. Os avisos automáticos do sistema — triagem de chamados, aprovações e propostas — saem por aqui.",
      render: () => <EmailTesteSettings />,
    },
    {
      key: "tickets-aprovacao",
      icon: ShieldCheck,
      iconColor: "text-emerald-300",
      title: "Chamados — Aprovação",
      description:
        "Se os chamados faturáveis deste espaço precisam do aval do solicitante antes de entrar na fila, quem aprova e em quanto tempo. O limite de exposição em aberto continua valendo de qualquer forma.",
      // Só faz sentido onde existe formulário de chamados — nos demais
      // espaços não há o que configurar, e o ícone só geraria dúvida.
      visible: Boolean(getTicketForm(space.id)),
      render: () => <TicketsAprovacaoSettings />,
    },
    {
      key: "tickets-avisos",
      icon: Inbox,
      iconColor: "text-sky-300",
      title: "Chamados — Avisos",
      description:
        "O e-mail que recebe cada novo chamado assim que a OS é criada. É a equipe que faz a triagem — separado do aprovador.",
      // Mesma regra do card de aprovação: sem formulário de chamados no
      // espaço, não há OS para avisar.
      visible: Boolean(getTicketForm(space.id)),
      render: () => (
        <>
          <TicketsAvisosSettings />
          <ClosureAutoSettings />
        </>
      ),
    },
    {
      key: "tickets-fila-sla",
      icon: ListOrdered,
      iconColor: "text-amber-300",
      title: "Chamados — Fila e SLA",
      description:
        "Prazos em dias úteis para chamados urgentes e padrão, além da quantidade de atendimentos que a previsão considera em paralelo.",
      visible: Boolean(getTicketForm(space.id)),
      render: () => <TicketsSlaSettings />,
    },
    {
      key: "projetos-modelos",
      icon: FolderKanban,
      iconColor: "text-emerald-300",
      title: `${projectsLabel(space)} — Modelos`,
      description:
        "Modelos de projeto deste espaço: tarefas padrão por etapa, com tempo por complexidade e marcação de obrigatória. Servem só para CRIAR — o projeto recebe uma cópia, então mudar o modelo depois não altera projeto já criado.",
      visible: space.showProjectWorkspace,
      render: () => <ProjectTemplatesSettings />,
    },
    {
      key: "precificacao",
      icon: Calculator,
      iconColor: "text-orange-300",
      title: "Precificação",
      description:
        "Fundação financeira da calculadora de preços: parâmetros do espaço atual (margem, impostos, reserva, horas produtivas) e SLA — cada espaço é independente, um não interfere no outro. Categoria, área técnica e complexidade são selecionadas na criação do serviço; o custo por hora é calculado automaticamente a partir das contas a pagar recorrentes lançadas no Financeiro do espaço.",
      render: () => <PrecificaSettings />,
    },
    {
      key: "historico-precos",
      icon: History,
      iconColor: "text-orange-300",
      title: "Histórico de preços",
      description:
        "Cada mudança real de preço (manual ou pelo recálculo automático) grava uma versão congelada — propostas e contratos já emitidos preservam o preço que valia no momento (§8-10).",
      render: () => <HistoricoPrecosSettings />,
    },
    {
      key: "historico-versoes",
      icon: History,
      iconColor: "text-orange-300",
      title: "Histórico de propostas",
      description:
        "Cada mudança relevante numa proposta (itens, desconto, novo cálculo) grava uma versão congelada — propostas antigas preservam os parâmetros usados no momento (§24).",
      render: () => <HistoricoVersoesSettings />,
    },
    {
      key: "empresa",
      icon: Building2,
      iconColor: "text-orange-300",
      title: "Dados da empresa",
      description: "Telefone, e-mail e cidade exibidos na proposta comercial.",
      render: () => <EmpresaSettings />,
    },
    {
      key: "empresa-horario",
      icon: Clock,
      iconColor: "text-emerald-300",
      title: "Empresa — Horário de funcionamento",
      description:
        "Dias, horário e fuso da empresa — referência do prazo de início dos chamados na fila. Feriados nacionais já contam sozinhos; recesso, feriado local e plantão entram aqui como exceção.",
      // Só faz sentido onde existe formulário de chamados — é o único
      // consumidor deste horário hoje (Tickets, 2C).
      visible: Boolean(getTicketForm(space.id)),
      render: () => <EmpresaHorarioSettings />,
    },
    {
      key: "modelos-contrato",
      icon: FileText,
      iconColor: "text-orange-300",
      title: "Modelos de contrato",
      description:
        "Edite o modelo padrão do contrato de prestação de serviços. Use variáveis como {{CONTRATANTE_NOME}} — elas serão substituídas automaticamente pelos dados do cliente e da proposta ao gerar cada contrato.",
      render: () => <ContractTemplatesSettings />,
    },
    {
      key: "clausulas-contrato",
      icon: FileText,
      iconColor: "text-orange-300",
      title: "Cláusulas contratuais",
      description:
        "Cláusulas específicas atribuídas a serviços do catálogo. Quando a proposta aceita inclui um desses serviços (direto ou dentro de um combo), a cláusula entra automaticamente no texto do contrato gerado — sem duplicar se dois serviços da mesma proposta compartilharem a mesma cláusula.",
      render: () => <ContractClausesSettings />,
    },
    {
      key: "funcoes-equipe",
      icon: Users,
      iconColor: "text-orange-300",
      title: "Funções da equipe",
      description:
        "Catálogo de funções (Designer, Gestor de Tráfego...) que resolvem pra uma pessoa por vez. Atividades geradas automaticamente podem apontar pra uma função em vez de uma pessoa — trocar quem exerce a função não exige tocar em nenhuma tarefa já gerada.",
      render: () => <TeamRolesSettings />,
    },
    {
      key: "crm-pipelines",
      icon: Target,
      iconColor: "text-orange-300",
      title: "CRM · Pipelines",
      description:
        "Funis e etapas do Kanban de negócios. Mais de um pipeline pode existir por espaço (ex.: Comercial, Sites, Tráfego) — cada um com suas próprias etapas, cores e ordem.",
      visible: space.showCrm,
      render: () => <CrmPipelinesSettings />,
    },
    {
      key: "crm-tags",
      icon: Tags,
      iconColor: "text-orange-300",
      title: "CRM · Tags",
      description:
        "Classificação livre de negócios (ex.: Prioridade, Indicação). Usadas no formulário do negócio e exibidas no card do Kanban.",
      visible: space.showCrm,
      render: () => (
        <CrmCatalogSettings
          kind="TAG"
          emptyHint="Nenhuma tag cadastrada ainda."
        />
      ),
    },
    {
      key: "crm-objecoes",
      icon: ThumbsDown,
      iconColor: "text-orange-300",
      title: "CRM · Objeções",
      description:
        'Objeção principal registrada no negócio (ex.: Preço, Sem orçamento). Uma por negócio — o histórico de mudanças fica na timeline (aba "Histórico").',
      visible: space.showCrm,
      render: () => (
        <CrmCatalogSettings
          kind="OBJECTION"
          emptyHint="Nenhuma objeção cadastrada ainda."
        />
      ),
    },
    {
      key: "crm-motivos-perda",
      icon: TrendingDown,
      iconColor: "text-orange-300",
      title: "CRM · Motivos de perda",
      description:
        "Exigido ao marcar um negócio como perdido. Excluir um motivo em uso é bloqueado até os negócios serem atualizados.",
      visible: space.showCrm,
      render: () => (
        <CrmCatalogSettings
          kind="LOSS_REASON"
          emptyHint="Nenhum motivo de perda cadastrado ainda."
        />
      ),
    },
    {
      key: "crm-metas",
      icon: Trophy,
      iconColor: "text-orange-300",
      title: "CRM · Metas comerciais",
      description:
        "Meta de receita e/ou negócios ganhos por mês — do time inteiro ou por vendedor. Acompanhamento em CRM › Visão geral.",
      visible: space.showCrm,
      render: () => <CrmGoalsSettings />,
    },
    {
      key: "metas",
      icon: Target,
      iconColor: "text-orange-300",
      title: "Metas",
      description:
        "Defina objetivos anuais e acompanhe o ritmo necessário para atingir as metas do espaço.",
      visible: availableGoalMetrics(space).length > 0,
      render: () => <GoalsSettings />,
    },
    {
      key: "metas-empresa",
      icon: Target,
      iconColor: "text-emerald-300",
      title: "Meta da empresa",
      description:
        "Meta anual de receita recebida da empresa, somando os espaços consolidados. Independe das metas de cada espaço. Só o responsável pela conta.",
      visible: space.companyHub === true,
      render: () => <GoalsSettings scope="company" />,
    },
    {
      key: "modelo-execucao",
      icon: ListChecks,
      iconColor: "text-orange-300",
      title: "Modelo de execução",
      description:
        "Atividades que são geradas automaticamente como tarefas quando o cliente assina o contrato deste serviço — com prazo relativo ao início do contrato (D+N), função responsável, dependência entre atividades, SLA e tipo de aprovação.",
      render: () => <ActivityTemplatesSettings />,
    },
    {
      key: "datas-comemorativas",
      icon: CalendarDays,
      iconColor: "text-pink-300",
      title: "Datas comemorativas",
      description:
        'Datas extras que aparecem no calendário editorial de todos os clientes (além das 24 padrão do Brasil). Adicione manualmente ou importe uma planilha Excel/CSV com colunas "nome" e "dia" (formato MM-DD).',
      render: () => <DatasComemorativasSettings />,
    },
    {
      key: "lembretes-editorial",
      icon: Bell,
      iconColor: "text-pink-300",
      title: "Lembretes editoriais",
      description:
        "Liga/desliga, horário e antecedência do aviso por e-mail sobre posts e reuniões agendados. Disparado pelo cron /api/cron/lembretes-editorial (ver docs/n8n) — precisa estar configurado no N8N pra funcionar.",
      render: () => <LembretesEditorialSettings />,
    },
    {
      key: "whatsapp",
      icon: Plug,
      iconColor: "text-emerald-300",
      title: "Integração · WhatsApp",
      description:
        "Conecte um número por espaço lendo o QR code. Use números dedicados ao atendimento — a conexão é não-oficial e tem risco de bloqueio. A API oficial (Cloud) entra numa fase seguinte.",
      render: () => <WhatsAppSettings />,
    },
    {
      key: "telegram",
      icon: Plug,
      iconColor: "text-sky-300",
      title: "Integração · Telegram",
      description:
        "Conecte a conta do Telegram do espaço lendo o QR code (senha de duas etapas, se houver). A sessão fica cifrada no servidor; desconectar revoga o acesso. Atendimento pelo inbox chega na próxima etapa.",
      render: () => <TelegramSettings />,
    },
    {
      key: "n8n",
      icon: Workflow,
      iconColor: "text-cyan-300",
      title: "Integração · n8n",
      description:
        "Cadastre a URL e a API key do n8n para listar workflows, acompanhar execuções e diagnosticar a conexão da aba Automações.",
      render: () => <N8nSettings />,
    },
    {
      key: "provedores",
      icon: Network,
      iconColor: "text-violet-300",
      title: "Provedores",
      description:
        "Sistemas externos revendidos sob a marca da LeadForge: o que cada um sabe fazer (criar, suspender, reativar, encerrar), se é automático ou manual, e as operações pendentes para você confirmar.",
      render: () => <ProvedoresSettings />,
    },
    {
      key: "quick-replies",
      icon: Zap,
      iconColor: "text-amber-300",
      title: "Mensagens rápidas",
      description:
        "Respostas prontas usadas no chat, específicas deste espaço. Para gerenciar outro espaço, troque no seletor de espaço (topo do menu).",
      render: () => (
        <QuickRepliesSettings space={space.id} spaceName={space.name} />
      ),
    },
    {
      key: "departamentos",
      icon: Inbox,
      iconColor: "text-cyan-300",
      title: "Departamentos",
      description:
        'As filas de atendimento deste espaço — o mesmo campo usado no filtro "fila" e no seletor de departamento da conversa. Arquivar preserva o histórico das conversas já classificadas nele.',
      render: () => (
        <DepartmentsSettings space={space.id} spaceName={space.name} />
      ),
    },
    {
      key: "fluxos-automaticos",
      icon: Workflow,
      iconColor: "text-cyan-300",
      title: "Fluxos automáticos",
      description:
        "Sequência de mensagens enviada automaticamente quando alguém fala pela primeira vez com este número. Só um fluxo pode ficar ativo por vez neste espaço.",
      render: () => <WaFlowsSettings space={space.id} spaceName={space.name} />,
    },
  ].filter((f) => f.visible !== false);
}

/**
 * "Conta" e "Usuários" navegam pra rota própria (`href`) em vez de inline —
 * são páginas com dado sensível (2FA, gestão de usuários) que já existem e
 * são testadas; duplicar a busca de dados aqui só pra caber no padrão
 * inline não valeria o risco. "Conta" aparece pra qualquer usuário logado;
 * "Usuários" só pra admin, mesma regra que já tinha na sidebar.
 */
function buildPersonalFeatures(
  isTenantAdmin: boolean,
  isMasterAdmin: boolean,
): Feature[] {
  return [
    {
      key: "conta",
      icon: UserCircle,
      iconColor: "text-orange-300",
      title: "Conta",
      description: "Nome, e-mail e verificação em duas etapas (2FA).",
      href: "/dashboard/conta",
    },
    {
      key: "usuarios",
      icon: UserCog,
      iconColor: "text-orange-300",
      title: "Usuários",
      description: "Convide, edite e gerencie o acesso da equipe ao painel.",
      href: "/dashboard/usuarios",
      // Cadastro e monitoramento de usuários é Configurações: dono da conta
      // ou Master. Esconder o ícone não é o controle — a página e as APIs
      // repetem a checagem no servidor.
      visible: isTenantAdmin,
    },
    {
      key: "observabilidade",
      icon: ShieldAlert,
      iconColor: "text-red-300",
      title: "Observabilidade",
      description:
        "Logs técnicos de erro do sistema (WARN/ERROR/CRITICAL) — exclusivo de Administrador Master.",
      href: "/dashboard/configuracoes/observabilidade",
      // Esconder o ícone não é o controle de acesso — a rota em si exige
      // requireMasterAdmin() de novo no server component da página. Isso
      // aqui só evita mostrar um link que vai dar 403 pra quem não é master.
      visible: isMasterAdmin,
    },
    {
      key: "saas",
      icon: Layers,
      iconColor: "text-orange-300",
      title: "Catálogo SaaS",
      description:
        "Consulta de produtos, organizações e direitos. Sem publicação nem cobrança. Exclusivo de Administrador Master.",
      href: "/dashboard/configuracoes/saas",
      visible: isMasterAdmin,
    },
  ].filter((f) => f.visible !== false);
}

export function ConfiguracoesGrid({
  space,
  isTenantAdmin,
  isMasterAdmin,
}: {
  space: SpaceConfig;
  /** Dono da conta ou Master — quem pode configurar o sistema. */
  isTenantAdmin: boolean;
  isMasterAdmin: boolean;
}) {
  // "Conta" é de todo mundo; o resto de Configurações é do dono da conta (ou
  // Master). Admin operacional continua com o painel inteiro, só não
  // configura o sistema.
  const features = isTenantAdmin
    ? [
        ...buildPersonalFeatures(isTenantAdmin, isMasterAdmin),
        ...buildAdminFeatures(space),
      ]
    : buildPersonalFeatures(isTenantAdmin, isMasterAdmin);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const active = features.find((f) => f.key === activeKey && f.render) ?? null;

  if (active?.render) {
    const Icon = active.icon;
    return (
      <div>
        <button
          type="button"
          onClick={() => setActiveKey(null)}
          className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-navy-100/60 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </button>
        <div className="mb-3 flex items-center gap-2">
          <Icon className={`h-4 w-4 ${active.iconColor}`} />
          <h2 className="text-sm font-semibold text-white">{active.title}</h2>
        </div>
        <p className="mb-4 max-w-2xl text-xs leading-relaxed text-navy-100/50">
          {active.description}
        </p>
        {active.render()}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {features.map((f) => {
        const Icon = f.icon;
        const tileClassName =
          "flex flex-col items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-5 text-center transition-all duration-200 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/10 hover:shadow-lg";
        const tileContent = (
          <>
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/10">
              <Icon className={`h-5 w-5 ${f.iconColor}`} />
            </span>
            <span className="text-xs font-semibold leading-tight text-white">
              {f.title}
            </span>
          </>
        );
        return f.href ? (
          <Link key={f.key} href={f.href} className={tileClassName}>
            {tileContent}
          </Link>
        ) : (
          <button
            key={f.key}
            type="button"
            onClick={() => setActiveKey(f.key)}
            className={tileClassName}
          >
            {tileContent}
          </button>
        );
      })}
    </div>
  );
}
