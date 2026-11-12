/**
 * Espaços de trabalho (workspaces) do LeadForge OS — fonte ÚNICA de verdade.
 *
 * Cada espaço define seu nome, identidade visual, colunas do Kanban, rótulos
 * das abas e segmentos de cliente. Trocar de espaço muda o conteúdo de todo o
 * painel (clientes, tarefas, Meu Dia, Dashboard) — os dados são isolados pelo
 * campo `space` em Client/Task.
 *
 * Este módulo é seguro para client e server (sem dependências de runtime).
 */

import type { TaskStatus } from "@prisma/client";

export const SPACE_COOKIE = "lf_space";

/**
 * Espaço escolhido por quem chama: o da aba do painel (Bug-009 — cada aba no
 * seu espaço) ou o do agente por chave de API. Sempre validado contra os
 * espaços permitidos no servidor (`lib/spaces/server.ts`).
 */
export const SPACE_HEADER = "x-leadforge-space";

export type SpaceId = "marketing" | "solar" | "myfamily" | "particular";

/**
 * Como a Central de E-mails trata destinatários de cópia neste Space.
 * Vive no SpaceConfig estático — sem migration de tipo.
 *
 * - MULTI_CLIENT: vários Clients; recipients podem ser por Client (+ Space-wide).
 * - DEDICATED_CLIENT: operação dedicada; recipients só no Space (clientId null).
 * - NONE: sem Central de cópias (ex.: particular).
 */
export type ClientScope = "MULTI_CLIENT" | "DEDICATED_CLIENT" | "NONE";

/** @deprecated Preferir `ClientScope` (Etapa 4B). */
export type SpaceClientScope = ClientScope;

export const SPACE_IDS: SpaceId[] = [
  "marketing",
  "solar",
  "myfamily",
  "particular",
];
export const DEFAULT_SPACE: SpaceId = "marketing";

/**
 * Espaço do tenant SaaS (D37, Bug-021 I.3): chave fixa DENTRO do tenant
 * próprio, nunca por omissão. O isolamento vem do `tenantId`; o espaço é só
 * partição. Igual a `DEFAULT_SPACE` por decisão, não por acaso: não use um no
 * lugar do outro.
 */
export const SAAS_SPACE: SpaceId = "marketing";

export interface KanbanColumn {
  status: TaskStatus;
  label: string;
}

export interface SpaceAccent {
  /** Gradiente do badge/logo do espaço (classes Tailwind literais). */
  badge: string;
  /** Cor de texto de destaque. */
  text: string;
  /** Cor de fundo do "dot" indicador. */
  dot: string;
}

export interface SpaceConfig {
  id: SpaceId;
  /** Nome exibido no seletor de espaço e no cabeçalho. */
  name: string;
  /** Subtítulo curto (área de atuação). */
  tagline: string;
  /** Letra do badge do espaço. */
  initial: string;
  accent: SpaceAccent;
  /**
   * Escopo de Client para a Central de E-mails (cópia / recipients).
   * Independente de `showClients` — MyFamily pode exibir clientes e ainda
   * ser DEDICATED_CLIENT para regras de CC.
   */
  clientScope: ClientScope;
  /** Exibe o módulo Clientes (nav, KPIs, vínculo de tarefa). Espaços internos
   *  (ex.: trabalho CLT) não têm carteira de clientes. */
  showClients: boolean;
  /** Exibe o módulo Comercial (catálogo de Serviços & Combos). */
  showCommercial: boolean;
  /** Exibe o módulo CRM (funil de leads). Espaços com funil próprio (ex.: solar
   *  usa o Kanban de Projetos) não precisam. */
  showCrm: boolean;
  /** Exibe o módulo Financeiro (contas a receber/pagar, cobranças recorrentes). */
  showFinance: boolean;
  /** Exibe o botão "Distribuir lucro" e os KPIs de Lucro no Financeiro —
   *  só faz sentido em espaços de negócio com sócios (marketing/solar); em
   *  espaços de finanças pessoais (particular) não há o que distribuir.
   *  É também o gate do cron mensal de distribuição
   *  (`/api/cron/distribuicao-socios`): a tela e a execução automática
   *  respondem à MESMA chave, nunca a duas. */
  showProfitDistribution?: boolean;
  /** Inscreve o espaço no ciclo DIÁRIO de cobrança sincronizada
   *  (`/api/cron/cobrancas` → `runBillingCycle`): envia o link de pagamento
   *  por e-mail ao cliente e bloqueia quem está com fatura vencida há mais
   *  de 15 dias.
   *
   *  É POLÍTICA FINANCEIRA, não disponibilidade de módulo — por isso é uma
   *  chave própria e explícita. Antes, `BILLING_SPACES` era DERIVADO de
   *  `showClients && showFinance`, o que significava que apenas exibir os
   *  módulos Clientes e Financeiro num espaço novo já disparava e-mail para
   *  cliente real, em silêncio. Disponibilizar módulo nunca pode, sozinho,
   *  ligar efeito externo: quem cobra é esta linha. */
  runsSyncedBilling?: boolean;
  /** Exibe o Cofre de Acessos (status dos acessos dos clientes, sem senha). */
  showAccessVault?: boolean;
  /** Exibe o módulo Automações (integração N8N). */
  showAutomations: boolean;
  /** Usa o módulo Projetos de Engenharia (Kanban por tipo + cadastro tabela)
   *  no lugar do Kanban de Tarefas linear. A aba "board" aponta p/ /dashboard/projetos. */
  showProjects?: boolean;
  /** Exibe o módulo Gestão de Tráfego (controle diário de campanhas FB/Google). */
  showCampaigns?: boolean;
  /** Exibe a aba Jornada de Trabalho (análise de tempo executado por tarefa). */
  showJourney?: boolean;
  /** Exibe a aba Tickets/Helpdesk (triagem de chamados abertos pela página
   *  pública /abrir-chamado/[espaço]). A config do formulário fica em
   *  Back_end/src/lib/tickets/form-config.ts. */
  showTickets?: boolean;
  /** Exibe "Gestão SaaS" (administração do SaaS: planos, organizações,
   *  anúncios, suporte). Só o espaço da agência; o item continua exigindo
   *  Administrador Master (Feature-019). */
  showSaasAdmin?: boolean;
  /** Caminho comercial/divulgável do formulário, no domínio do LeadForge
   *  (ex.: "/ChamadosMyfamilybrasil"). O middleware reescreve esse path pra
   *  /abrir-chamado/[espaço] — REWRITE, nunca redirect: a URL divulgada
   *  continua visível no navegador. Não depende de DNS: funciona assim que a
   *  aplicação sobe. Grafado aqui EXATAMENTE como é divulgado (o casamento
   *  no middleware é case-insensitive, mas este valor é o canônico exibido e
   *  copiado no painel). `undefined` = espaço sem caminho comercial; a rota
   *  /abrir-chamado/[espaço] continua sendo o fallback SEMPRE. */
  ticketsVanityPath?: string;
  /** Exibe a aba Arquivos (histórico de relatórios de arquivamento gerados pela
   *  retenção de 30 dias). */
  showFiles?: boolean;
  /** Exibe o módulo Reuniões (fluxo de reunião cronometrada com checklist que
   *  vira tarefas). Reutilizável em todos os espaços. */
  showMeetings?: boolean;
  /** Exibe a aba Relatórios (Jornada/Tarefas/Planejamentos/Reuniões
   *  consolidados por período — leitura agregada, sem escrita). Reutilizável
   *  em qualquer espaço; hoje só MyFamily liga. */
  showReports?: boolean;
  /** Permite vincular um colaborador responsável à tarefa (junto do cliente,
   *  quando o espaço também tiver `showClients`, ou sozinho — ex.: MyFamily,
   *  que não tem carteira de clientes). */
  showAssignee?: boolean;
  /** Exibe os campos "Categoria" e "Departamento" no formulário de tarefa.
   *  Espaços operacionais sem essa classificação (ex.: MyFamily) desligam.
   *  Default `true` quando ausente — os dois campos já são opcionais no
   *  schema, então omitir aqui não afeta nenhum outro espaço. */
  showTaskCategoryFields?: boolean;
  /** Exibe atalhos de prazo (Hoje/Amanhã/3/5/7/15 dias/Personalizado) perto
   *  do campo "Prazo" do formulário de tarefa — mesmo componente
   *  (DateShortcuts) e presets usados no encerramento de reunião e no
   *  planejamento de projeto. Default `false`/ausente — o campo continua só
   *  o `<input type="date">` de sempre nos demais espaços. */
  showTaskDateShortcuts?: boolean;
  /** PR12 — exige `Task.clientId` sempre que o `workContext` efetivo da
   *  tarefa for `CLIENT_OPERATIONAL` (ou a tarefa tiver `contractId`, que
   *  força esse contexto server-side). NUNCA usar `showClients` sozinho
   *  pra essa decisão — `solar` também tem `showClients:true`, mas usa
   *  `ProjectPlan`/Project como unidade de execução principal, não o
   *  padrão Task-por-ActivityTemplate de marketing (ver auditoria PR12).
   *  Default `false`/ausente — nenhum outro espaço muda de comportamento. */
  requireClientForOperationalTasks?: boolean;
  /** Exibe a área Projetos de ProjectPlan (etapas, Beta, garantia, chamados
   *  relacionados) em /dashboard/planejamentos. NÃO é o `showProjects` —
   *  aquele é o Kanban de projetos de engenharia solar (model `Project`),
   *  outro domínio. Default `false`/ausente. */
  showProjectWorkspace?: boolean;
  /** Exibe, na tela de encerrar reunião, a ação "Gerar ações da reunião"
   *  (criar tarefas / planejamento de projeto / ambos — com atalhos de
   *  prazo, responsável e observação por item). Default `false`/ausente —
   *  os demais espaços continuam com a tela de encerramento atual, sem
   *  nenhuma mudança de comportamento. */
  showMeetingProjectPlanning?: boolean;
  /** Exibe a aba "Planejamento" (contas a pagar agrupadas por mês). */
  showBillPlanning?: boolean;
  /** Troca o Dashboard (visão geral) padrão de Tarefas/Projetos por uma visão
   *  financeira (receita/despesa do mês e ano, saldo por categoria). */
  showFinanceDashboard?: boolean;
  /** Entra na consolidação financeira da empresa (Feature-005): os
   *  lançamentos continuam no espaço; a visão do hub só os SOMA, por
   *  consulta. Default `false`/ausente — o Particular (pessoa física) nunca
   *  liga. Ver `CONSOLIDATED_SPACE_IDS`. */
  includeInCompanyConsolidation?: boolean;
  /** Espaço que exibe a visão consolidada e onde vive a concessão
   *  `CONSOLIDATED` dos agentes. Exatamente um (`COMPANY_HUB_SPACE`). */
  companyHub?: boolean;
  /** Exibe o cadastro de Cartões de Crédito e o vínculo de cartão nas
   *  Ferramentas/Assinaturas (espaço Particular). */
  showCreditCards?: boolean;
  /** Exibe Gastos Variáveis (Feature-007): abas por categoria com orçamento
   *  do mês sobre os lançamentos do Financeiro. Módulo de finanças pessoais,
   *  só do Particular por decisão do dono — fora da matriz dos espaços
   *  operacionais (`module-availability.test.ts`). As categorias das abas
   *  (`VARIABLE_EXPENSE_TABS`) precisam existir em `categories`. */
  showVariableExpenses?: boolean;
  /** Exibe o módulo Prospecção (busca de empresas via Google Maps, com
   *  importação manual pro CRM). Só faz sentido em espaço com `showCrm`. */
  showProspecting?: boolean;
  /** Sugestões de segmento para o cadastro de cliente neste espaço. */
  segments: string[];
  /** Sugestões de categoria de lançamento no Financeiro (mesmo padrão de
   *  `segments`, mas para o módulo Financeiro em vez de Clientes). Quando
   *  presente, também é reaproveitada pelo módulo Ferramentas/Assinaturas
   *  em vez da lista fixa (TOOL_CATEGORIES) — assim o Invoice sincronizado
   *  usa uma categoria que já existe no Financeiro deste espaço. */
  categories?: string[];
  /** Rótulos das abas que mudam por espaço. */
  nav: {
    /** Aba inicial (rota /dashboard). */
    home: string;
    /** Aba do Kanban (rota /dashboard/tarefas). */
    board: string;
    /** Aba Financeiro — default "Financeiro" quando ausente. */
    finance?: string;
    /**
     * Aba da área de Projetos (ProjectPlan) — default "Projetos" quando
     * ausente (ex.: "Desenvolvimento" no Ultratech Sistemas). É só RÓTULO:
     * a feature, a rota (/dashboard/planejamentos), os models e as APIs são
     * os mesmos em todo espaço que a tenha ligada.
     */
    projects?: string;
    /** Aba Ferramentas — default "Ferramentas" quando ausente (ex.:
     *  "Assinaturas" no espaço Particular). */
    tools?: string;
  };
  board: {
    /** Colunas exibidas no Kanban, na ordem. */
    columns: KanbanColumn[];
    /** Status inicial de uma tarefa criada neste espaço. */
    defaultStatus: TaskStatus;
    /** Status considerados "concluído" (saem de ativas, contam como done). */
    doneStatuses: TaskStatus[];
    /** Status que tiram a tarefa do radar (concluído + cancelado/perdido). */
    inactiveStatuses: TaskStatus[];
  };
}

export const SPACES: Record<SpaceId, SpaceConfig> = {
  // -------------------------------------------------------------------------
  // Marketing & Software — o espaço original (LeadForge Digital)
  // -------------------------------------------------------------------------
  marketing: {
    id: "marketing",
    name: "LeadForge Digital",
    tagline: "Marketing, Tráfego & Software",
    initial: "L",
    accent: {
      badge: "from-orange-500 to-orange-400",
      text: "text-orange-400",
      dot: "bg-orange-400",
    },
    clientScope: "MULTI_CLIENT",
    showClients: true,
    showCommercial: true,
    showCrm: true,
    showFinance: true,
    showProfitDistribution: true,
    runsSyncedBilling: true,
    includeInCompanyConsolidation: true,
    companyHub: true,
    showAccessVault: true,
    showAutomations: true,
    showCampaigns: true,
    showProspecting: true,
    showJourney: true,
    showTickets: true,
    showSaasAdmin: true,
    showProjectWorkspace: true,
    showFiles: true,
    showMeetings: true,
    showReports: true,
    showBillPlanning: true,
    showCreditCards: true,
    showAssignee: true,
    requireClientForOperationalTasks: true,
    segments: [
      "beleza",
      "advocacia",
      "petshop",
      "saúde",
      "alimentação",
      "comércio local",
      "serviços",
      "outro",
    ],
    nav: { home: "Meu Dia", board: "Tarefas" },
    board: {
      columns: [
        { status: "BACKLOG", label: "Backlog" },
        { status: "TODO", label: "A Fazer" },
        { status: "IN_PROGRESS", label: "Em Andamento" },
        { status: "WAITING_CLIENT", label: "Aguardando Cliente" },
        { status: "REVIEW", label: "Em Revisão" },
        { status: "DONE", label: "Concluído" },
      ],
      defaultStatus: "BACKLOG",
      doneStatuses: ["DONE"],
      inactiveStatuses: ["DONE", "CANCELLED"],
    },
  },

  // -------------------------------------------------------------------------
  // Energia Solar / Engenharia Elétrica — Ultratech Sistemas
  // -------------------------------------------------------------------------
  solar: {
    id: "solar",
    name: "Ultratech Sistemas",
    tagline: "Energia Solar & Engenharia Elétrica",
    initial: "U",
    accent: {
      badge: "from-cyan-500 to-cyan-400",
      text: "text-cyan-400",
      dot: "bg-cyan-400",
    },
    clientScope: "MULTI_CLIENT",
    showClients: true,
    showCommercial: true,
    // O board do espaço continua sendo o Kanban de engenharia solar
    // (`showProjects`); o CRM entra como módulo ADICIONAL, não substitui o
    // funil de projetos nem muda a rota do board.
    showCrm: true,
    showFinance: true,
    showProfitDistribution: true,
    runsSyncedBilling: true,
    includeInCompanyConsolidation: true,
    showAccessVault: true,
    showAutomations: true,
    showCampaigns: true,
    showProspecting: true,
    showProjects: true,
    showProjectWorkspace: true,
    showJourney: true,
    showTickets: true,
    showFiles: true,
    showMeetings: true,
    showReports: true,
    showBillPlanning: true,
    showCreditCards: true,
    segments: [
      "residencial",
      "comercial",
      "rural",
      "industrial",
      "poder público",
      "outro",
    ],
    // "Desenvolvimento" é a MESMA área de Projetos do MyFamily (mesma rota,
    // mesmos models) — só o rótulo muda. `board` aqui continua sendo o
    // Kanban de engenharia solar (/dashboard/projetos), outro domínio.
    nav: { home: "Meu Dia", board: "Projetos", projects: "Desenvolvimento" },
    board: {
      columns: [
        { status: "SOLAR_LEAD", label: "Lead" },
        { status: "SOLAR_TECH_VISIT", label: "Visita Técnica" },
        { status: "SOLAR_PROPOSAL", label: "Proposta" },
        { status: "SOLAR_NEGOTIATION", label: "Negociação" },
        { status: "SOLAR_CONTRACT", label: "Contrato" },
        { status: "SOLAR_PROJECT", label: "Projeto/Homologação" },
        { status: "SOLAR_INSTALL", label: "Instalação" },
        { status: "SOLAR_DONE", label: "Concluído" },
      ],
      defaultStatus: "SOLAR_LEAD",
      doneStatuses: ["SOLAR_DONE"],
      // CANCELLED não é coluna do board solar (o pipeline é todo SOLAR_*),
      // mas passou a ser um status alcançável pela Task-âncora de reuniões
      // canceladas (cancelMeeting, lib/reunioes/repository.ts) — sem entrar
      // aqui, ela some do Kanban (sem coluna) mas continuaria contando como
      // "ativa" em relatórios/dashboards que filtram por inactiveStatuses.
      // Inativa ≠ concluída: doneStatuses continua só SOLAR_DONE.
      inactiveStatuses: ["SOLAR_DONE", "CANCELLED"],
    },
  },

  // -------------------------------------------------------------------------
  // MyFamily — execução de serviços/tarefas (trabalho CLT, espaço interno)
  // Reaproveita os status existentes. Como todo Space operacional, dispõe dos
  // módulos da plataforma; o que o distingue continua sendo o COMPORTAMENTO
  // (tarefa concluída é somente-leitura, sem categoria/departamento) e os
  // Tickets usam o mesmo tenant `leadforge`, isolados pela coluna `space`.
  // -------------------------------------------------------------------------
  myfamily: {
    id: "myfamily",
    name: "MyFamily",
    tagline: "Execução & Tarefas (CLT)",
    initial: "M",
    accent: {
      badge: "from-emerald-500 to-emerald-400",
      text: "text-emerald-400",
      dot: "bg-emerald-400",
    },
    clientScope: "DEDICATED_CLIENT",
    showClients: true,
    showCommercial: true,
    showCrm: true,
    // Financeiro disponível, mas SEM as duas políticas financeiras
    // automáticas: `runsSyncedBilling` e `showProfitDistribution` seguem
    // desligados, então o espaço não entra no ciclo de cobrança (e-mail ao
    // cliente + bloqueio) nem na distribuição mensal de lucro. Entra na
    // consolidação da empresa só como SOMA (Feature-005, que substitui a
    // "opção B" de 2026-10-08): os lançamentos continuam aqui.
    showFinance: true,
    includeInCompanyConsolidation: true,
    showAccessVault: true,
    showAutomations: true,
    showCampaigns: true,
    showProspecting: true,
    showBillPlanning: true,
    showCreditCards: true,
    showJourney: true,
    showAssignee: true,
    showTaskCategoryFields: false,
    showTaskDateShortcuts: true,
    showMeetingProjectPlanning: true,
    showProjectWorkspace: true,
    showTickets: true,
    ticketsVanityPath: "/ChamadosMyfamilybrasil",
    showFiles: true,
    showMeetings: true,
    showReports: true,
    segments: [],
    nav: { home: "Meu Dia", board: "Tarefas" },
    board: {
      columns: [
        { status: "TODO", label: "A Fazer" },
        { status: "IN_PROGRESS", label: "Em Andamento" },
        { status: "REVIEW", label: "Em Revisão" },
        { status: "DONE", label: "Concluído" },
      ],
      defaultStatus: "TODO",
      doneStatuses: ["DONE"],
      inactiveStatuses: ["DONE", "CANCELLED"],
    },
  },

  // -------------------------------------------------------------------------
  // Particular — finanças e organização pessoal (sem clientes/negócio)
  //
  // EXCEÇÃO DELIBERADA à regra "todo Space operacional dispõe dos módulos
  // existentes" (decisão do proprietário): este é o Space Pessoal, não
  // operacional, e mantém o recorte enxuto de finanças pessoais. Não é
  // esquecimento — ao adicionar um módulo novo, não o ligue aqui por simetria.
  // -------------------------------------------------------------------------
  particular: {
    id: "particular",
    name: "Particular",
    tagline: "Finanças e organização pessoal",
    initial: "P",
    accent: {
      badge: "from-violet-500 to-violet-400",
      text: "text-violet-400",
      dot: "bg-violet-400",
    },
    clientScope: "NONE",
    showClients: false,
    showCommercial: false,
    showCrm: false,
    showFinance: true,
    showBillPlanning: true,
    showFinanceDashboard: true,
    showAccessVault: true,
    showAutomations: false,
    showFiles: true,
    showCreditCards: true,
    showVariableExpenses: true,
    categories: [
      "Moradia",
      "Alimentação",
      "Transporte",
      "Saúde",
      "Lazer",
      "Educação",
      "Assinaturas",
      "Energia Elétrica",
      "Internet",
      "Cartão de Crédito",
      "Prestação Apartamento",
      "Prestação Carro",
      "Dívida",
      "Impostos (IPTU/IPVA)",
      "Multas de Trânsito",
      "Religião",
      "Investimentos",
      "Fundo de Reserva",
      "Gasolina",
      "Lanches",
      "Marketplace / Compras",
      "Farmácia",
      "Outros",
    ],
    segments: [],
    nav: {
      home: "Meu Dia",
      board: "Tarefas",
      finance: "Financeiro Pessoal",
      tools: "Assinaturas",
    },
    board: {
      columns: [
        { status: "TODO", label: "A Fazer" },
        { status: "IN_PROGRESS", label: "Em Andamento" },
        { status: "REVIEW", label: "Em Revisão" },
        { status: "DONE", label: "Concluído" },
      ],
      defaultStatus: "TODO",
      doneStatuses: ["DONE"],
      inactiveStatuses: ["DONE", "CANCELLED"],
    },
  },
};

export function isSpaceId(value: unknown): value is SpaceId {
  return SPACE_IDS.includes(value as SpaceId);
}

/** Retorna a config do espaço (fallback para o padrão se inválido). */
export function getSpace(id: unknown): SpaceConfig {
  return isSpaceId(id) ? SPACES[id] : SPACES[DEFAULT_SPACE];
}

/** Espaços somados na visão financeira da empresa, na ordem de `SPACE_IDS`. */
export const CONSOLIDATED_SPACE_IDS: SpaceId[] = SPACE_IDS.filter(
  (id) => SPACES[id].includeInCompanyConsolidation === true,
);

/** O espaço que exibe a consolidação. Falha no carregamento se não houver
 *  exatamente um — dois hubs deixariam a concessão ambígua. */
export const COMPANY_HUB_SPACE: SpaceId = (() => {
  const hubs = SPACE_IDS.filter((id) => SPACES[id].companyHub === true);
  if (hubs.length !== 1) {
    throw new Error("SpaceConfig: exatamente um espaço deve ter companyHub.");
  }
  return hubs[0];
})();

/** Lista enxuta para o seletor (sem expor detalhes internos). */
export interface SpaceOption {
  id: SpaceId;
  name: string;
  tagline: string;
  initial: string;
  accent: SpaceAccent;
}

export const SPACE_OPTIONS: SpaceOption[] = SPACE_IDS.map((id) => {
  const s = SPACES[id];
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline,
    initial: s.initial,
    accent: s.accent,
  };
});

// ---------- CAMINHO COMERCIAL DE TICKETS ----------
// Allowlist EXPLÍCITA path → espaço, derivada só de `ticketsVanityPath`
// (config estática acima), nunca de input do request. A CHAVE é minúscula
// para o casamento tolerar a grafia que a pessoa digitar; o VALOR guarda o
// espaço e a grafia canônica, que é o que o painel exibe e copia.
//
// Não existe mais allowlist por HOST: o formulário mora exclusivamente no
// domínio do LeadForge. Um Host arbitrário nunca escolhe espaço nenhum
// porque nenhuma decisão aqui olha para o Host.
export const TICKETS_VANITY_PATHS: Readonly<
  Record<string, { space: SpaceId; canonical: string }>
> = Object.freeze(
  Object.fromEntries(
    SPACE_IDS.filter((id) => SPACES[id].ticketsVanityPath).map((id) => {
      const canonical = SPACES[id].ticketsVanityPath as string;
      return [canonical.toLowerCase(), { space: id, canonical }];
    }),
  ),
);

/**
 * Espaço dono deste caminho comercial, ou `null`. O casamento ignora
 * maiúsculas/minúsculas e uma barra final, então `/ChamadosMyfamilybrasil`,
 * `/chamadosmyfamilybrasil` e `/CHAMADOSMYFAMILYBRASIL/` chegam todos no
 * mesmo espaço — sem nunca virar redirect (que, com case variável, é
 * justamente o que produziria loop).
 */
export function spaceForTicketsVanityPath(pathname: string): SpaceId | null {
  const normalized = pathname.toLowerCase().replace(/\/+$/, "");
  // Raiz nunca é caminho comercial — sem esta guarda, um `ticketsVanityPath`
  // configurado como "/" sequestraria a home do site inteiro.
  if (!normalized) return null;
  return TICKETS_VANITY_PATHS[normalized]?.space ?? null;
}

/**
 * Rótulo da área de Projetos neste espaço — "Projetos" por padrão. Existe
 * para que nenhuma tela precise perguntar QUAL espaço está ativo: espaço é
 * contexto, a feature é da plataforma, e a diferença é só este texto.
 */
export function projectsLabel(space: SpaceConfig): string {
  return space.nav.projects ?? "Projetos";
}

/** Caminho público do formulário deste espaço: o comercial quando existe,
 *  senão a rota canônica `/abrir-chamado/[espaço]`, que sempre funciona. É
 *  o que o painel exibe e copia. Relativo de propósito — o domínio certo é
 *  sempre o do próprio painel, então nunca há URL absoluta errada pra copiar. */
export function ticketsPublicPath(space: SpaceConfig): string {
  return space.ticketsVanityPath ?? `/abrir-chamado/${space.id}`;
}
