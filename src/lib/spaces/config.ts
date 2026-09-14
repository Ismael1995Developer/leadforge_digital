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

export type SpaceId = "marketing" | "solar" | "myfamily" | "particular";

export const SPACE_IDS: SpaceId[] = [
  "marketing",
  "solar",
  "myfamily",
  "particular",
];
export const DEFAULT_SPACE: SpaceId = "marketing";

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
   *  espaços de finanças pessoais (particular) não há o que distribuir. */
  showProfitDistribution?: boolean;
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
   *  src/lib/tickets/form-config.ts. */
  showTickets?: boolean;
  /** Domínio white-label PÚBLICO do formulário de chamado deste espaço (só
   *  hostname, sem protocolo — ex.: "chamados.myfamilybrasil.com.br").
   *  Quando presente, o middleware (src/middleware.ts) reescreve esse host
   *  internamente pra /abrir-chamado/[espaço] (sem redirect, sem mudar a URL
   *  do navegador) e a aba Tickets mostra/copia essa URL em vez da rota
   *  interna do LeadForge. `undefined` = sem domínio próprio; a rota interna
   *  (/abrir-chamado/[espaço] no domínio do LeadForge) continua sendo o
   *  fallback SEMPRE, mesmo quando um domínio próprio está configurado. */
  ticketsCustomDomain?: string;
  /** Caminho comercial/divulgável do formulário no domínio PRINCIPAL do
   *  LeadForge (ex.: "/ChamadosMyfamilybrasil"). O middleware reescreve esse
   *  path pra /abrir-chamado/[espaço] — REWRITE, nunca redirect: a URL
   *  divulgada continua visível no navegador. Diferente de
   *  `ticketsCustomDomain`, não depende de DNS nenhum: funciona assim que a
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
  /** Exibe o cadastro de Cartões de Crédito e o vínculo de cartão nas
   *  Ferramentas/Assinaturas (espaço Particular). */
  showCreditCards?: boolean;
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
    showClients: true,
    showCommercial: true,
    showCrm: true,
    showFinance: true,
    showProfitDistribution: true,
    showAccessVault: true,
    showAutomations: true,
    showCampaigns: true,
    showProspecting: true,
    showJourney: true,
    showFiles: true,
    showMeetings: true,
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
    showClients: true,
    showCommercial: true,
    showCrm: false,
    showFinance: true,
    showProfitDistribution: true,
    showAutomations: false,
    showProjects: true,
    showJourney: true,
    showFiles: true,
    showMeetings: true,
    segments: [
      "residencial",
      "comercial",
      "rural",
      "industrial",
      "poder público",
      "outro",
    ],
    nav: { home: "Meu Dia", board: "Projetos" },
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
  // Reaproveita os status existentes (sem carteira de clientes).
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
    showClients: false,
    showCommercial: false,
    showCrm: false,
    showFinance: false,
    showAccessVault: true,
    showAutomations: false,
    showJourney: true,
    showAssignee: true,
    showTaskCategoryFields: false,
    showTaskDateShortcuts: true,
    showMeetingProjectPlanning: true,
    showTickets: true,
    ticketsCustomDomain: "chamados.myfamilybrasil.com.br",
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

// ---------- DOMÍNIO WHITE-LABEL DE TICKETS ----------
// Allowlist EXPLÍCITA hostname → espaço, derivada só de `ticketsCustomDomain`
// (config estática acima, nunca de input do usuário/request). O middleware
// (src/middleware.ts) usa isso pra decidir se reescreve um host pra
// /abrir-chamado/[espaço] — um hostname que não está aqui NUNCA escolhe
// espaço nenhum, seja lá o que o header Host da requisição disser.
export const TICKETS_WHITE_LABEL_HOSTS: Readonly<Record<string, SpaceId>> =
  Object.freeze(
    Object.fromEntries(
      SPACE_IDS.filter((id) => SPACES[id].ticketsCustomDomain).map((id) => [
        SPACES[id].ticketsCustomDomain as string,
        id,
      ]),
    ),
  );

/** Espaço dono deste hostname white-label de tickets, ou `null` — nunca
 *  inventa/infere, só consulta a allowlist explícita acima. */
export function spaceForTicketsHost(hostname: string): SpaceId | null {
  return TICKETS_WHITE_LABEL_HOSTS[hostname.toLowerCase()] ?? null;
}

// ---------- CAMINHO COMERCIAL DE TICKETS (domínio principal) ----------
// Mesma ideia da allowlist de hosts acima, para PATH: derivada só de
// `ticketsVanityPath` (config estática), nunca de input do request. A CHAVE é
// minúscula para o casamento tolerar a grafia que a pessoa digitar; o VALOR
// guarda o espaço e a grafia canônica, que é o que o painel exibe e copia.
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

/** URL pública ABSOLUTA do formulário de chamado deste espaço — domínio
 *  próprio quando configurado, senão `null` (o caller usa a rota interna
 *  `/abrir-chamado/[espaço]` no domínio do LeadForge como fallback, sempre
 *  disponível independente do domínio próprio existir ou não). */
export function ticketsCustomUrl(space: SpaceConfig): string | null {
  return space.ticketsCustomDomain
    ? `https://${space.ticketsCustomDomain}`
    : null;
}
