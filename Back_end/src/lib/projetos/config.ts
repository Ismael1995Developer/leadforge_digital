/**
 * Projetos de Engenharia Elétrica — fonte ÚNICA de verdade (espaço `solar`).
 *
 * Substitui o Kanban linear único do espaço solar por um módulo de Projetos:
 * ~50 serviços de engenharia agrupados em 5 FLUXOS (famílias de Kanban). O
 * "tipo de projeto" (serviceType) aponta para um fluxo (que define as colunas
 * do quadro) e carrega seu próprio schema de campos. A concessionária pode
 * acrescentar etapas/campos (override).
 *
 * Decisões de modelagem (ver memória leadforge-projetos-engenharia):
 *  - `flow` / `stage` / `serviceType` são String (não enum Prisma) → permite
 *    personalizar etapas e salvar modelos sem migração.
 *  - Reprova = coluna dedicada "Reprovado/Correção" em cada fluxo.
 *  - CPFL/RGE é o processo-base; overrides por sigla ficam aqui (code).
 *
 * Seguro para client e server (sem dependências de runtime).
 */

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export type ProjectFlowId =
  | "gd" // Geração Distribuída / homologação
  | "entrada" // Padrão de entrada / ligação
  | "projeto" // Projeto técnico (entrega de projeto)
  | "laudo" // Laudo / vistoria / termografia
  | "auditoria"; // Auditoria / eficiência energética

export const PROJECT_FLOW_IDS: ProjectFlowId[] = [
  "gd",
  "entrada",
  "projeto",
  "laudo",
  "auditoria",
];

export type StageKind = "normal" | "done" | "rework";

export interface ProjectStage {
  /** Chave estável (ex.: "gd_docs"). É o valor gravado em Project.stage. */
  id: string;
  label: string;
  /** normal (padrão) | done (concluído) | rework (Reprovado/Correção). */
  kind?: StageKind;
}

export interface ProjectFlow {
  id: ProjectFlowId;
  name: string;
  /** Etapas na ordem das colunas do Kanban. */
  stages: ProjectStage[];
  /** Etapa inicial de um projeto novo neste fluxo. */
  defaultStage: string;
}

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "date"
  | "select"
  | "checkbox" // booleano (☐/☒) — declarações dos anexos
  | "file"; // upload (vira ProjectDocument)

export interface FieldDef {
  /** Chave dentro de Project.data (ex.: "potenciaKwp"). */
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Para type "select". */
  options?: { value: string; label: string }[];
  /** Agrupamento visual no formulário (ex.: "Documentação", "Técnico"). */
  group?: string;
  placeholder?: string;
  /** Sufixo de unidade exibido (ex.: "kWp", "A"). */
  unit?: string;
}

export interface ServiceType {
  /** Chave estável (ex.: "microgeracao_fv"). Gravado em Project.serviceType. */
  id: string;
  /** Prefixo do código auto-gerado do projeto (ex.: "MICRO" → MICRO-0001).
   *  Único por serviço; a numeração é sequencial DENTRO do prefixo. */
  codePrefix: string;
  label: string;
  flow: ProjectFlowId;
  /** Etapas extras acrescentadas a este serviço (ex.: MT → aprovação). */
  extraStages?: ProjectStage[];
}

// ---------------------------------------------------------------------------
// 5 FLUXOS (famílias de Kanban)
// ---------------------------------------------------------------------------

export const REWORK_STAGE_ID = "rework";

/** Coluna de reprova, comum a todos os fluxos. */
const reworkStage: ProjectStage = {
  id: REWORK_STAGE_ID,
  label: "Reprovado / Correção",
  kind: "rework",
};

export const PROJECT_FLOWS: Record<ProjectFlowId, ProjectFlow> = {
  // Fluxo 1 — Geração Distribuída (processo real CPFL/RGE, caso majoritário)
  gd: {
    id: "gd",
    name: "Geração Distribuída",
    defaultStage: "gd_docs",
    stages: [
      { id: "gd_docs", label: "Coleta de Documentos" },
      { id: "gd_art", label: "Emissão ART/TRT" },
      { id: "gd_anexos", label: "Anexos E e F + Assinatura" },
      { id: "gd_projeto", label: "Projeto (AutoCAD)" },
      { id: "gd_protocolo", label: "Solicitação na Concessionária" },
      { id: "gd_aprovacao", label: "Aprovação" },
      { id: "gd_inspecao", label: "Inspeção" },
      { id: "gd_medidor", label: "Troca do Medidor" },
      { id: "gd_done", label: "Concluído", kind: "done" },
      reworkStage,
    ],
  },

  // Fluxo 2 — Padrão de entrada / ligação
  entrada: {
    id: "entrada",
    name: "Padrão de Entrada / Ligação",
    defaultStage: "ent_levantamento",
    stages: [
      { id: "ent_levantamento", label: "Levantamento" },
      { id: "ent_projeto", label: "Projeto do Padrão" },
      { id: "ent_protocolo", label: "Protocolo na Concessionária" },
      { id: "ent_aprovacao", label: "Aguardando Aprovação" },
      { id: "ent_execucao", label: "Execução do Padrão" },
      { id: "ent_vistoria", label: "Vistoria" },
      { id: "ent_done", label: "Ligado / Concluído", kind: "done" },
      reworkStage,
    ],
  },

  // Fluxo 3 — Projeto técnico (entrega de projeto)
  projeto: {
    id: "projeto",
    name: "Projeto Técnico",
    defaultStage: "prj_briefing",
    stages: [
      { id: "prj_briefing", label: "Briefing / Levantamento" },
      { id: "prj_dev", label: "Desenvolvimento do Projeto" },
      { id: "prj_revisao", label: "Revisão Interna" },
      { id: "prj_art", label: "Emissão de ART" },
      { id: "prj_entrega", label: "Entrega ao Cliente" },
      { id: "prj_done", label: "Concluído", kind: "done" },
      reworkStage,
    ],
  },

  // Fluxo 4 — Laudo / vistoria / termografia
  laudo: {
    id: "laudo",
    name: "Laudo / Vistoria / Termografia",
    defaultStage: "lau_solicitacao",
    stages: [
      { id: "lau_solicitacao", label: "Solicitação" },
      { id: "lau_agendamento", label: "Agendamento" },
      { id: "lau_campo", label: "Vistoria / Medição em Campo" },
      { id: "lau_elaboracao", label: "Elaboração do Laudo" },
      { id: "lau_revisao", label: "Revisão" },
      { id: "lau_entrega", label: "Entrega" },
      { id: "lau_done", label: "Concluído", kind: "done" },
      reworkStage,
    ],
  },

  // Fluxo 5 — Auditoria / eficiência energética
  auditoria: {
    id: "auditoria",
    name: "Auditoria / Eficiência Energética",
    defaultStage: "aud_diagnostico",
    stages: [
      { id: "aud_diagnostico", label: "Coleta de Dados / Diagnóstico" },
      { id: "aud_analise", label: "Análise Técnica" },
      { id: "aud_estudo", label: "Estudo / Proposta" },
      { id: "aud_apresentacao", label: "Apresentação ao Cliente" },
      { id: "aud_implementacao", label: "Implementação" },
      { id: "aud_done", label: "Concluído", kind: "done" },
      reworkStage,
    ],
  },
};

/** Etapa extra para projetos em Média Tensão (subestação, cabine, posto). */
const mtApprovalStage: ProjectStage = {
  id: "prj_concessionaria",
  label: "Aprovação da Concessionária",
};

// ---------------------------------------------------------------------------
// CATÁLOGO DE SERVIÇOS (~50) → fluxo
// ---------------------------------------------------------------------------

export const SERVICE_TYPES: ServiceType[] = [
  // --- Fluxo GD ---
  {
    id: "microgeracao_fv",
    codePrefix: "MICRO",
    label: "Microgeração Fotovoltaica",
    flow: "gd",
  },
  {
    id: "minigeracao_fv",
    codePrefix: "MINI",
    label: "Minigeração Fotovoltaica",
    flow: "gd",
  },
  {
    id: "usina_solo",
    codePrefix: "USINA",
    label: "Usina Fotovoltaica em Solo",
    flow: "gd",
  },
  {
    id: "bombeamento_solar",
    codePrefix: "BOMBA",
    label: "Bombeamento Solar",
    flow: "gd",
  },
  {
    id: "regularizacao_gd",
    codePrefix: "REGUL",
    label: "Regularização de GD Existente",
    flow: "gd",
  },
  {
    id: "ampliacao_solar",
    codePrefix: "AMPSOL",
    label: "Ampliação de Sistema Solar",
    flow: "gd",
  },

  // --- Fluxo Padrão de Entrada / Ligação ---
  {
    id: "ligacao_nova",
    codePrefix: "LIG",
    label: "Ligação Nova",
    flow: "entrada",
  },
  {
    id: "aumento_carga",
    codePrefix: "AUMCAR",
    label: "Aumento de Carga",
    flow: "entrada",
  },
  {
    id: "alteracao_carga_fase",
    codePrefix: "ALTCF",
    label: "Alteração de Carga/Fase",
    flow: "entrada",
  },
  {
    id: "padrao_residencial",
    codePrefix: "PADRES",
    label: "Padrão de Entrada Residencial",
    flow: "entrada",
  },
  {
    id: "padrao_comercial",
    codePrefix: "PADCOM",
    label: "Padrão de Entrada Comercial",
    flow: "entrada",
  },
  {
    id: "padrao_industrial",
    codePrefix: "PADIND",
    label: "Padrão de Entrada Industrial",
    flow: "entrada",
  },
  {
    id: "adequacao_medicao",
    codePrefix: "ADQMED",
    label: "Adequação de Medição",
    flow: "entrada",
  },
  {
    id: "separacao_medidores",
    codePrefix: "SEPMED",
    label: "Separação de Medidores",
    flow: "entrada",
  },
  {
    id: "agrupamento_medidores",
    codePrefix: "AGRMED",
    label: "Agrupamento de Medidores",
    flow: "entrada",
  },

  // --- Fluxo Projeto Técnico ---
  {
    id: "projeto_eletrico_residencial",
    codePrefix: "PROJRES",
    label: "Projeto Elétrico Residencial",
    flow: "projeto",
  },
  {
    id: "projeto_eletrico_comercial",
    codePrefix: "PROJCOM",
    label: "Projeto Elétrico Comercial",
    flow: "projeto",
  },
  {
    id: "projeto_eletrico_predial",
    codePrefix: "PROJPRED",
    label: "Projeto Elétrico Predial",
    flow: "projeto",
  },
  {
    id: "projeto_eletrico_industrial",
    codePrefix: "PROJIND",
    label: "Projeto Elétrico Industrial",
    flow: "projeto",
  },
  {
    id: "projeto_qgbt_qdc",
    codePrefix: "QGBT",
    label: "Projeto de QGBT/QDC/QDCA",
    flow: "projeto",
  },
  {
    id: "seletividade_protecao",
    codePrefix: "SELET",
    label: "Coordenação e Seletividade de Proteção",
    flow: "projeto",
  },
  {
    id: "dimensionamento_condutores",
    codePrefix: "DIMCON",
    label: "Dimensionamento de Condutores e Proteções",
    flow: "projeto",
  },
  {
    id: "projeto_spda",
    codePrefix: "SPDA",
    label: "Projeto de SPDA",
    flow: "projeto",
  },
  {
    id: "projeto_aterramento",
    codePrefix: "ATERR",
    label: "Projeto de Aterramento Elétrico",
    flow: "projeto",
  },
  {
    id: "projeto_dps",
    codePrefix: "DPS",
    label: "Projeto de DPS",
    flow: "projeto",
  },
  // Média tensão — fluxo de projeto + aprovação da concessionária
  {
    id: "projeto_subestacao",
    codePrefix: "SUBEST",
    label: "Projeto de Subestação",
    flow: "projeto",
    extraStages: [mtApprovalStage],
  },
  {
    id: "projeto_cabine_primaria",
    codePrefix: "CABINE",
    label: "Projeto de Cabine Primária",
    flow: "projeto",
    extraStages: [mtApprovalStage],
  },
  {
    id: "projeto_posto_transformacao",
    codePrefix: "POSTO",
    label: "Projeto de Posto de Transformação",
    flow: "projeto",
    extraStages: [mtApprovalStage],
  },

  // --- Fluxo Laudo / Vistoria / Termografia ---
  {
    id: "laudo_instalacoes",
    codePrefix: "LINST",
    label: "Laudo de Instalações Elétricas",
    flow: "laudo",
  },
  { id: "laudo_nr10", codePrefix: "NR10", label: "Laudo NR-10", flow: "laudo" },
  {
    id: "pie",
    codePrefix: "PIE",
    label: "Prontuário das Instalações Elétricas (PIE)",
    flow: "laudo",
  },
  {
    id: "laudo_aterramento",
    codePrefix: "LATERR",
    label: "Laudo de Aterramento",
    flow: "laudo",
  },
  {
    id: "laudo_spda",
    codePrefix: "LSPDA",
    label: "Laudo de SPDA",
    flow: "laudo",
  },
  {
    id: "inspecao_spda",
    codePrefix: "INSPDA",
    label: "Inspeção de SPDA",
    flow: "laudo",
  },
  {
    id: "medicao_aterramento",
    codePrefix: "MEDAT",
    label: "Medição de Resistência de Aterramento",
    flow: "laudo",
  },
  {
    id: "termografia",
    codePrefix: "TERMO",
    label: "Laudo de Termografia",
    flow: "laudo",
  },
  {
    id: "laudo_eficiencia",
    codePrefix: "LEFIC",
    label: "Laudo de Eficiência Energética",
    flow: "laudo",
  },
  {
    id: "relatorio_seguradora",
    codePrefix: "RELSEG",
    label: "Relatório para Seguradora",
    flow: "laudo",
  },
  {
    id: "relatorio_licitacao",
    codePrefix: "RELLIC",
    label: "Relatório para Licitação",
    flow: "laudo",
  },
  {
    id: "parecer_tecnico",
    codePrefix: "PARECER",
    label: "Parecer Técnico Elétrico",
    flow: "laudo",
  },

  // --- Fluxo Auditoria / Eficiência ---
  {
    id: "auditoria_energetica",
    codePrefix: "AUDENER",
    label: "Auditoria Energética",
    flow: "auditoria",
  },
  {
    id: "analise_demanda",
    codePrefix: "ANDEM",
    label: "Análise de Demanda Contratada",
    flow: "auditoria",
  },
  {
    id: "correcao_fp",
    codePrefix: "CORRFP",
    label: "Correção de Fator de Potência",
    flow: "auditoria",
  },
  {
    id: "analise_consumo",
    codePrefix: "ANCONS",
    label: "Análise de Consumo",
    flow: "auditoria",
  },
  {
    id: "viabilidade_solar",
    codePrefix: "VIABSOL",
    label: "Estudo de Viabilidade Solar",
    flow: "auditoria",
  },
  {
    id: "qualidade_energia",
    codePrefix: "QUALEN",
    label: "Análise de Qualidade de Energia",
    flow: "auditoria",
  },
  {
    id: "monitoramento",
    codePrefix: "MONIT",
    label: "Monitoramento de Performance",
    flow: "auditoria",
  },
  {
    id: "plano_economia",
    codePrefix: "PLANOEC",
    label: "Plano de Economia de Energia",
    flow: "auditoria",
  },
];

// ---------------------------------------------------------------------------
// SCHEMA DE CAMPOS por serviço
// GD detalhado (piloto). Demais usam um baseline; refinamos depois.
// ---------------------------------------------------------------------------

/** Campos comuns a qualquer projeto (vão para Project.data). O título é um
 *  campo top-level (Project.title) e é renderizado à parte pelo formulário. */
export const BASE_FIELDS: FieldDef[] = [
  {
    name: "responsavel",
    label: "Responsável técnico",
    type: "text",
    group: "Geral",
  },
  {
    name: "observacoes",
    label: "Observações",
    type: "textarea",
    group: "Geral",
  },
  // Titular/contato — antes só existia (como texto) dentro do Anexo F da GD;
  // todo tipo de projeto precisa poder registrar quem é o titular, mesmo sem
  // Anexo E/F aplicável. "Cliente" acima é o parceiro/revenda, não sempre a
  // mesma pessoa do titular da instalação.
  {
    name: "titularDoc",
    label: "CPF/CNPJ do titular",
    type: "text",
    group: "Titular",
  },
  {
    name: "titularTelefone",
    label: "Telefone do titular",
    type: "text",
    group: "Titular",
  },
  {
    name: "titularEmail",
    label: "E-mail do titular",
    type: "text",
    group: "Titular",
  },
  // Concessionária/protocolo — antes só existia no fluxo GD; todo tipo de
  // projeto protocola algo na concessionária.
  {
    name: "numeroProtocolo",
    label: "Nº do protocolo (concessionária)",
    type: "text",
    group: "Concessionária",
  },
  {
    name: "dataProtocolo",
    label: "Data do protocolo",
    type: "date",
    group: "Concessionária",
  },
];

/** Campos do fluxo GD (microgeração e afins). */
const GD_FIELDS: FieldDef[] = [
  // Documentação do cliente (etapa Coleta de Documentos)
  {
    name: "uc",
    label: "Nº da Unidade Consumidora (UC)",
    type: "text",
    group: "Documentação",
  },
  {
    name: "doc_cliente",
    label: "CPF/CNH do cliente",
    type: "file",
    group: "Documentação",
  },
  {
    name: "doc_conta_energia",
    label: "Conta de energia",
    type: "file",
    group: "Documentação",
  },
  {
    name: "doc_foto_padrao",
    label: "Foto do padrão de entrada",
    type: "file",
    group: "Documentação",
  },
  {
    name: "doc_equipamentos",
    label: "Modelos dos equipamentos (datasheet)",
    type: "file",
    group: "Documentação",
  },
  // Técnico
  {
    name: "classe",
    label: "Classe de ligação",
    type: "select",
    group: "Técnico",
    options: [
      { value: "mono", label: "Monofásico" },
      { value: "bi", label: "Bifásico" },
      { value: "tri", label: "Trifásico" },
    ],
  },
  {
    name: "potenciaKwp",
    label: "Potência do sistema",
    type: "number",
    unit: "kWp",
    group: "Técnico",
  },
  {
    name: "qtdModulos",
    label: "Quantidade de módulos",
    type: "number",
    group: "Técnico",
  },
  {
    name: "modeloModulo",
    label: "Modelo do módulo",
    type: "text",
    group: "Técnico",
  },
  {
    name: "potenciaInversor",
    label: "Potência do inversor",
    type: "number",
    unit: "kW",
    group: "Técnico",
  },
  {
    name: "modeloInversor",
    label: "Modelo do inversor",
    type: "text",
    group: "Técnico",
  },
  // Concessionária / protocolo (numeroProtocolo/dataProtocolo agora em
  // BASE_FIELDS — universal, não só GD).
  {
    name: "numeroArt",
    label: "Nº da ART/TRT",
    type: "text",
    group: "Homologação",
  },
  {
    name: "dataParecer",
    label: "Data do parecer de acesso",
    type: "date",
    group: "Homologação",
  },
  {
    name: "dataVistoria",
    label: "Data da vistoria",
    type: "date",
    group: "Homologação",
  },
];

/** Baseline para fluxos ainda não detalhados. (Endereço fica no AddressFieldset.) */
const BASELINE_FIELDS: FieldDef[] = [
  {
    name: "uc",
    label: "Nº da Unidade Consumidora (UC)",
    type: "text",
    group: "Local",
  },
  {
    name: "numeroArt",
    label: "Nº da ART/TRT",
    type: "text",
    group: "Documentação",
  },
  {
    name: "descricaoTecnica",
    label: "Descrição técnica / escopo",
    type: "textarea",
    group: "Técnico",
  },
];

/** Campos por fluxo (refinaremos por serviço conforme necessário). */
const FIELDS_BY_FLOW: Record<ProjectFlowId, FieldDef[]> = {
  gd: GD_FIELDS,
  entrada: BASELINE_FIELDS,
  projeto: BASELINE_FIELDS,
  laudo: BASELINE_FIELDS,
  auditoria: BASELINE_FIELDS,
};

// ---------------------------------------------------------------------------
// CONCESSIONÁRIAS (RS / SC / SP) — lista para seleção
// Overrides de etapa/campo por sigla ficam em CONCESSIONARIA_OVERRIDES.
// ---------------------------------------------------------------------------

export type Uf = "RS" | "SC" | "SP";

export interface ConcessionariaSeed {
  uf: Uf;
  sigla: string;
  nome: string;
  tipo: "distribuidora" | "cooperativa";
}

export const CONCESSIONARIAS: ConcessionariaSeed[] = [
  // ----- RS -----
  {
    uf: "RS",
    sigla: "RGE",
    nome: "RGE / RGE Sul (grupo CPFL)",
    tipo: "distribuidora",
  },
  {
    uf: "RS",
    sigla: "CEEE_EQ",
    nome: "CEEE Equatorial",
    tipo: "distribuidora",
  },
  {
    uf: "RS",
    sigla: "DEMEI",
    nome: "DEMEI — Dep. Municipal de Energia de Ijuí",
    tipo: "distribuidora",
  },
  {
    uf: "RS",
    sigla: "ELETROCAR",
    nome: "Eletrocar — Centrais Elétricas de Carazinho",
    tipo: "distribuidora",
  },
  {
    uf: "RS",
    sigla: "HIDROPAN",
    nome: "Hidropan Distribuição de Energia",
    tipo: "distribuidora",
  },
  { uf: "RS", sigla: "MUX", nome: "Mux Energia", tipo: "distribuidora" },
  {
    uf: "RS",
    sigla: "UHENPAL",
    nome: "Nova Palma Energia / UHENPAL",
    tipo: "distribuidora",
  },
  {
    uf: "RS",
    sigla: "CERFOX",
    nome: "CERFOX — Fontoura Xavier",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CERMISSOES",
    nome: "CERMISSÕES — das Missões",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CELETRO",
    nome: "CELETRO — Centro Jacuí",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CERVALE",
    nome: "CERVALE — Vale do Jaguari",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CRELUZ",
    nome: "CRELUZ — Médio Uruguai",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CERTHIL",
    nome: "CERTHIL — Entre Rios",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "COOPERLUZ",
    nome: "COOPERLUZ — Fronteira Noroeste",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CERTAJA",
    nome: "CERTAJA — Taquari Jacuí",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "CRERAL",
    nome: "CRERAL — Alto Uruguai",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "COOPERSUL",
    nome: "COOPERSUL — Fronteira Sul",
    tipo: "cooperativa",
  },
  { uf: "RS", sigla: "CERTEL", nome: "CERTEL — Teutônia", tipo: "cooperativa" },
  {
    uf: "RS",
    sigla: "COOPERNORTE",
    nome: "COOPERNORTE — Litoral Norte",
    tipo: "cooperativa",
  },
  { uf: "RS", sigla: "CERILUZ", nome: "CERILUZ — Ijuí", tipo: "cooperativa" },
  {
    uf: "RS",
    sigla: "COSEL",
    nome: "COSEL — Sudeste de Eletrificação Rural",
    tipo: "cooperativa",
  },
  {
    uf: "RS",
    sigla: "COPREL",
    nome: "COPREL Cooperativa de Energia",
    tipo: "cooperativa",
  },

  // ----- SC -----
  {
    uf: "SC",
    sigla: "CELESC",
    nome: "CELESC Distribuição",
    tipo: "distribuidora",
  },
  {
    uf: "SC",
    sigla: "COOPERALIANCA",
    nome: "Cooperaliança",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "EFLUL",
    nome: "EFLUL — Força e Luz de Urussanga",
    tipo: "distribuidora",
  },
  {
    uf: "SC",
    sigla: "EFLJC",
    nome: "EFLJC / João Cesa",
    tipo: "distribuidora",
  },
  { uf: "SC", sigla: "DCELT", nome: "DCELT Energia", tipo: "distribuidora" },
  {
    uf: "SC",
    sigla: "CERGAPA",
    nome: "CERGAPA — Grão-Pará",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "COOPERA",
    nome: "COOPERA — Pioneira de Eletrificação",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERSUL",
    nome: "CERSUL — Distribuição de Energia",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CEJAMA",
    nome: "CEJAMA — Jacinto Machado",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CEGERO",
    nome: "CEGERO — São Ludgero",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERBRANORTE",
    nome: "CERBRANORTE — Braço do Norte",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERGAL",
    nome: "CERGAL — Anita Garibaldi",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERPALO",
    nome: "CERPALO — Paulo Lopes",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERMOFUL",
    nome: "CERMOFUL — Fumacense de Eletricidade",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERTREL",
    nome: "CERTREL — Treviso",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "COOPERMILA",
    nome: "COOPERMILA — Lauro Müller",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "COORSEL",
    nome: "COORSEL — Regional Sul",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CEESAM",
    nome: "CODESAM / CEESAM — Santa Maria",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CEPRAG",
    nome: "CEPRAG — Praia Grande",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERAL_ANITAPOLIS",
    nome: "CERAL — Anitápolis",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CEREJ",
    nome: "CEREJ — Senador Esteves Júnior",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERGRAL",
    nome: "CERGRAL — Gravatal",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERSAD",
    nome: "CERSAD — Salto Donner",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "COOPERZEM",
    nome: "COOPERZEM — Distribuição de Energia",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "CERACA",
    nome: "CERAÇÁ — Vale do Araçá",
    tipo: "cooperativa",
  },
  {
    uf: "SC",
    sigla: "COOPERCOCAL",
    nome: "COOPERCOCAL — Energética Cocal",
    tipo: "cooperativa",
  },

  // ----- SP -----
  {
    uf: "SP",
    sigla: "CPFL_PAULISTA",
    nome: "CPFL Paulista",
    tipo: "distribuidora",
  },
  {
    uf: "SP",
    sigla: "CPFL_PIRATININGA",
    nome: "CPFL Piratininga",
    tipo: "distribuidora",
  },
  {
    uf: "SP",
    sigla: "CPFL_SANTA_CRUZ",
    nome: "CPFL Santa Cruz",
    tipo: "distribuidora",
  },
  { uf: "SP", sigla: "EDP_SP", nome: "EDP São Paulo", tipo: "distribuidora" },
  { uf: "SP", sigla: "ENEL_SP", nome: "Enel São Paulo", tipo: "distribuidora" },
  {
    uf: "SP",
    sigla: "ENERGISA_SS",
    nome: "Energisa Sul-Sudeste",
    tipo: "distribuidora",
  },
  {
    uf: "SP",
    sigla: "NEOENERGIA_ELEKTRO",
    nome: "Neoenergia Elektro",
    tipo: "distribuidora",
  },
  {
    uf: "SP",
    sigla: "CEDRAP",
    nome: "CEDRAP — Alto Paraíba",
    tipo: "cooperativa",
  },
  { uf: "SP", sigla: "CEDRI", nome: "CEDRI — Itariri", tipo: "cooperativa" },
  {
    uf: "SP",
    sigla: "CEMIRIM",
    nome: "CEMIRIM — Mogi Mirim",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERIM",
    nome: "CERIM — Itu-Mairinque",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERIPA",
    nome: "CERIPA — Itaí-Paranapanema-Avaré",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERIS",
    nome: "CERIS — Itapecerica da Serra",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERMC",
    nome: "CERMC — Mogi das Cruzes",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERNHE",
    nome: "CERNHE — Novo Horizonte",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERPRO",
    nome: "CERPRO — Promissão",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERRP",
    nome: "CERRP — São José do Rio Preto",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CERVAM",
    nome: "CERVAM — Vale do Mogi",
    tipo: "cooperativa",
  },
  {
    uf: "SP",
    sigla: "CETRIL",
    nome: "CETRIL — Ibiúna e Região",
    tipo: "cooperativa",
  },
];

/**
 * Overrides por concessionária: etapas/campos extras quando uma distribuidora
 * difere do processo-base (CPFL/RGE). Vazio por ora — preencher conforme as
 * exceções reais forem aparecendo.
 */
export interface ConcessionariaOverride {
  /** Etapas extras acrescentadas ao fluxo. */
  extraStages?: ProjectStage[];
  /** Campos extras acrescentados ao formulário. */
  extraFields?: FieldDef[];
}

export const CONCESSIONARIA_OVERRIDES: Record<string, ConcessionariaOverride> =
  {};

// ---------------------------------------------------------------------------
// DOCUMENTOS POR CONCESSIONÁRIA (modelos preenchíveis — wizard "Próximo")
// Cada documento tem seu próprio schema de campos; os valores ficam em
// Project.data[docId]. Base para o futuro gerador (preenche o modelo .docx).
// ---------------------------------------------------------------------------

export interface DocumentTemplate {
  /** Chave estável (ex.: "anexo_e"). Namespace dos valores em Project.data. */
  id: string;
  label: string;
  description?: string;
  /** Fluxos em que o documento se aplica (default: só GD). */
  flows?: ProjectFlowId[];
  fields: FieldDef[];
  /**
   * Modelo .docx EMBUTIDO (padrão) para o gerador oficial. Arquivo em
   * Back_end/src/lib/projetos/templates/. A convenção de tags é: tag = nome do campo;
   * para `select`, há também `{campo_valor}` por opção (☒/☐). Concessionárias
   * podem substituir/adicionar modelos via upload (DocTemplate no banco).
   */
  docxTemplate?: string;
}

const FONTE_PRIMARIA = [
  { value: "solar", label: "Solar fotovoltaica" },
  { value: "hidraulica", label: "Hidráulica" },
  { value: "eolica", label: "Eólica" },
  { value: "biomassa", label: "Biomassa" },
  { value: "cogeracao", label: "Cogeração qualificada" },
  { value: "outra", label: "Outra" },
];

// Anexo E — Solicitação de Acesso (ANEEL REN 1.000/2021 / CPFL GED 15303)
const ANEXO_E: DocumentTemplate = {
  id: "anexo_e",
  label: "Anexo E — Solicitação de Acesso",
  description: "Formulário de solicitação de acesso (GED 15303).",
  docxTemplate: "anexo_e.docx",
  fields: [
    {
      name: "codigoUC",
      label: "1.1 Código da UC",
      type: "text",
      group: "1. Identificação da UC",
    },

    {
      name: "fontePrimaria",
      label: "2.1 Tipo de fonte primária",
      type: "select",
      options: FONTE_PRIMARIA,
      group: "2. Dados Técnicos",
    },
    {
      name: "potenciaKw",
      label: "2.2 Potência instalada total de geração",
      type: "number",
      unit: "kW",
      group: "2. Dados Técnicos",
    },
    {
      name: "tipoGeracao",
      label: "2.3 Tipo de geração",
      type: "select",
      options: [
        { value: "sincrona", label: "Máquina síncrona sem conversor" },
        { value: "inversor", label: "Conversor eletrônico / inversor" },
        { value: "mista", label: "Mista" },
        { value: "outra", label: "Outra" },
      ],
      group: "2. Dados Técnicos",
    },
    {
      name: "inversorFabricante",
      label: "2.4 Inversor — Fabricante",
      type: "text",
      group: "2. Dados Técnicos",
    },
    {
      name: "inversorModelo",
      label: "2.4 Inversor — Modelo",
      type: "text",
      group: "2. Dados Técnicos",
    },
    {
      name: "inversorQuantidade",
      label: "2.4 Inversor — Quantidade",
      type: "number",
      group: "2. Dados Técnicos",
    },
    {
      name: "inversorTensaoNominal",
      label: "2.4 Inversor — Tensão nominal de conexão",
      type: "text",
      unit: "V",
      group: "2. Dados Técnicos",
    },
    {
      name: "inversorPotenciaNominal",
      label: "2.4 Inversor — Potência nominal de conexão",
      type: "text",
      unit: "kW",
      group: "2. Dados Técnicos",
    },
    {
      name: "modalidadeCompensacao",
      label: "2.5 Modalidade de compensação",
      type: "select",
      options: [
        { value: "autoconsumo_local", label: "Autoconsumo local" },
        { value: "autoconsumo_remoto", label: "Autoconsumo remoto" },
        { value: "multiplas_uc", label: "Múltiplas unidades consumidoras" },
        { value: "geracao_compartilhada", label: "Geração compartilhada" },
      ],
      group: "2. Dados Técnicos",
    },
    {
      name: "armazenamento",
      label: "2.6 Armazenamento (bateria) — se houver",
      type: "text",
      group: "2. Dados Técnicos",
    },

    {
      name: "decl41",
      label: "4.1 Vistoria só após minha solicitação (opcional)",
      type: "checkbox",
      group: "4. Declarações",
    },
    {
      name: "decl42",
      label: "4.2 Renúncio ao direito de desistir do orçamento (opcional)",
      type: "checkbox",
      group: "4. Declarações",
    },
    {
      name: "decl43",
      label: "4.3 Autorizo entrega dos contratos junto ao orçamento (opcional)",
      type: "checkbox",
      group: "4. Declarações",
    },
    {
      name: "decl44",
      label: "4.4 Declaro instalações conforme normas (obrigatório)",
      type: "checkbox",
      group: "4. Declarações",
    },
    {
      name: "decl46",
      label: "4.6 Declaro que as informações são verdadeiras (obrigatório)",
      type: "checkbox",
      group: "4. Declarações",
    },

    {
      name: "solicitanteNome",
      label: "5.1 Nome do consumidor/representante",
      type: "text",
      group: "5. Identificação do solicitante",
    },
    {
      name: "solicitanteContato",
      label: "5.2 Telefone / e-mail",
      type: "text",
      group: "5. Identificação do solicitante",
    },
    {
      name: "local",
      label: "Local",
      type: "text",
      group: "5. Identificação do solicitante",
    },
    {
      name: "data",
      label: "Data",
      type: "date",
      group: "5. Identificação do solicitante",
    },
  ],
};

// Anexo F — Dados para Registro de Micro/Minigeradores (CPFL GED 15303)
const ANEXO_F: DocumentTemplate = {
  id: "anexo_f",
  label: "Anexo F — Dados para Registro",
  description: "Dados da UC, técnicos e da usina FV (GED 15303).",
  docxTemplate: "anexo_f.docx",
  fields: [
    {
      name: "titularNome",
      label: "1.1 Nome do titular",
      type: "text",
      required: true,
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularDoc",
      label: "1.2 CPF/CNPJ do titular",
      type: "text",
      required: true,
      group: "1. Unidade Consumidora",
    },
    {
      name: "numeroUC",
      label: "1.3 Número da UC",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularEndereco",
      label: "1.4 Endereço do titular",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularCep",
      label: "1.5 CEP",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularMunicipio",
      label: "1.6 Município",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "latitude",
      label: "1.7 Latitude (SIRGAS 2000)",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "longitude",
      label: "1.8 Longitude (SIRGAS 2000)",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularTelefone",
      label: "1.7 Telefone do titular",
      type: "text",
      group: "1. Unidade Consumidora",
    },
    {
      name: "titularEmail",
      label: "1.8 E-mail do titular",
      type: "text",
      group: "1. Unidade Consumidora",
    },

    {
      name: "padraoEntrada",
      label: "2.1 Padrão de entrada (GED 13/RIC BT)",
      type: "text",
      placeholder: "Ex.: B1",
      group: "2. Dados Técnicos",
    },
    {
      name: "tipoAtendimento",
      label: "2.2 Tipo de atendimento",
      type: "select",
      options: [
        { value: "aereo", label: "Aéreo" },
        { value: "subterraneo", label: "Subterrâneo" },
      ],
      group: "2. Dados Técnicos",
    },
    {
      name: "numeroFases",
      label: "2.3 Número de fases",
      type: "select",
      options: [
        { value: "monofasico", label: "Monofásico" },
        { value: "bifasico", label: "Bifásico" },
        { value: "trifasico", label: "Trifásico" },
      ],
      group: "2. Dados Técnicos",
    },
    {
      name: "cabosSecao",
      label: "2.4 Cabos (seção transversal)",
      type: "text",
      unit: "mm²",
      group: "2. Dados Técnicos",
    },
    {
      name: "caixaMedicao",
      label: "2.5 Caixa de medição (GED 14945)",
      type: "text",
      group: "2. Dados Técnicos",
    },
    {
      name: "disjuntor",
      label: "2.7 Disjuntor",
      type: "number",
      unit: "A",
      group: "2. Dados Técnicos",
    },

    {
      name: "respTecnicoNome",
      label: "Responsável técnico — Nome",
      type: "text",
      group: "Responsável Técnico",
    },
    {
      name: "respTecnicoCrea",
      label: "Nº do registro (CREA/CFT)",
      type: "text",
      group: "Responsável Técnico",
    },
    {
      name: "respTecnicoTelefone",
      label: "Telefone do responsável técnico",
      type: "text",
      group: "Responsável Técnico",
    },
    {
      name: "dataOperacao",
      label: "Data pretendida para entrada em operação",
      type: "date",
      group: "Responsável Técnico",
    },

    {
      name: "qtdModulos",
      label: "3.1 Quantidade total de módulos",
      type: "number",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "fabricanteModulos",
      label: "3.2 Fabricante(s) dos módulos",
      type: "text",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "modeloModulos",
      label: "3.3 Modelo(s) dos módulos",
      type: "text",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "areaArranjos",
      label: "3.4 Área total ocupada pelos arranjos",
      type: "number",
      unit: "m²",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "qtdInversores",
      label: "3.5 Quantidade total de inversores",
      type: "number",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "fabricanteInversores",
      label: "3.6 Fabricante(s) dos inversores",
      type: "text",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "modeloInversores",
      label: "3.7 Modelo(s) dos inversores",
      type: "text",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "potenciaPicoModulos",
      label: "3.8 Potência de pico dos módulos",
      type: "number",
      unit: "kWp",
      group: "3. Unidades Geradoras FV",
    },
    {
      name: "potenciaPicoInversores",
      label: "3.9 Potência de pico dos inversores",
      type: "number",
      unit: "kWp",
      group: "3. Unidades Geradoras FV",
    },
  ],
};

/**
 * Documentos por concessionária. Hoje: grupo CPFL (CPFL Paulista/Piratininga/
 * Santa Cruz + RGE) usa o GED 15303 (Anexo E e F). Adicionar outras é só
 * incluir a sigla aqui. Os campos só aparecem no fluxo GD (ver getProjectDocuments).
 */
export const CONCESSIONARIA_DOCUMENTS: Record<string, DocumentTemplate[]> = {
  CPFL_PAULISTA: [ANEXO_E, ANEXO_F],
  CPFL_PIRATININGA: [ANEXO_E, ANEXO_F],
  CPFL_SANTA_CRUZ: [ANEXO_E, ANEXO_F],
  RGE: [ANEXO_E, ANEXO_F],
};

// ---------------------------------------------------------------------------
// Helpers (puros — client/server safe)
// ---------------------------------------------------------------------------

export function getFlow(id: unknown): ProjectFlow | undefined {
  return typeof id === "string" && id in PROJECT_FLOWS
    ? PROJECT_FLOWS[id as ProjectFlowId]
    : undefined;
}

export function getServiceType(id: unknown): ServiceType | undefined {
  return SERVICE_TYPES.find((s) => s.id === id);
}

export function getServicesByFlow(flow: ProjectFlowId): ServiceType[] {
  return SERVICE_TYPES.filter((s) => s.flow === flow);
}

/**
 * Etapas efetivas de um projeto: fluxo-base + extras do serviço (ex.: MT) +
 * extras da concessionária. A coluna de reprova (rework) é mantida por último.
 */
export function resolveStages(
  serviceTypeId: string,
  concessionariaSigla?: string | null,
): ProjectStage[] {
  const service = getServiceType(serviceTypeId);
  if (!service) return [];
  const flow = PROJECT_FLOWS[service.flow];

  const base = flow.stages.filter((s) => s.kind !== "rework");
  const rework = flow.stages.find((s) => s.kind === "rework");

  const extras: ProjectStage[] = [
    ...(service.extraStages ?? []),
    ...(concessionariaSigla
      ? (CONCESSIONARIA_OVERRIDES[concessionariaSigla]?.extraStages ?? [])
      : []),
  ];

  // Insere as etapas extras antes da etapa "done".
  const doneIdx = base.findIndex((s) => s.kind === "done");
  const merged =
    doneIdx >= 0
      ? [...base.slice(0, doneIdx), ...extras, ...base.slice(doneIdx)]
      : [...base, ...extras];

  return rework ? [...merged, rework] : merged;
}

/**
 * Campos efetivos do formulário: base + campos do fluxo + extras da
 * concessionária.
 */
export function resolveFields(
  serviceTypeId: string,
  concessionariaSigla?: string | null,
): FieldDef[] {
  const service = getServiceType(serviceTypeId);
  if (!service) return BASE_FIELDS;
  const flowFields = FIELDS_BY_FLOW[service.flow] ?? [];
  const concFields = concessionariaSigla
    ? (CONCESSIONARIA_OVERRIDES[concessionariaSigla]?.extraFields ?? [])
    : [];
  return [...BASE_FIELDS, ...flowFields, ...concFields];
}

export function getConcessionariasByUf(uf: Uf): ConcessionariaSeed[] {
  return CONCESSIONARIAS.filter((c) => c.uf === uf);
}

/**
 * Documentos preenchíveis aplicáveis a um projeto (concessionária × serviço).
 * Default: só no fluxo GD. Vazio quando a concessionária não tem documentos.
 */
export function getProjectDocuments(
  serviceTypeId: string,
  concessionariaSigla?: string | null,
): DocumentTemplate[] {
  if (!concessionariaSigla) return [];
  const docs = CONCESSIONARIA_DOCUMENTS[concessionariaSigla];
  if (!docs) return [];
  const flow = getServiceType(serviceTypeId)?.flow;
  if (!flow) return [];
  return docs.filter((d) => (d.flows ?? ["gd"]).includes(flow));
}

/**
 * Colunas do Kanban de um fluxo: etapas-base + união das etapas extras de
 * todos os serviços daquele fluxo (ex.: MT), com a coluna de reprova por
 * último. Estável independentemente de quais projetos existem.
 */
export function getFlowBoardStages(flowId: ProjectFlowId): ProjectStage[] {
  const flow = PROJECT_FLOWS[flowId];
  const base = flow.stages.filter((s) => s.kind !== "rework");
  const rework = flow.stages.find((s) => s.kind === "rework");

  const extras: ProjectStage[] = [];
  for (const svc of getServicesByFlow(flowId)) {
    for (const st of svc.extraStages ?? []) {
      if (!extras.some((e) => e.id === st.id)) extras.push(st);
    }
  }

  const doneIdx = base.findIndex((s) => s.kind === "done");
  const merged =
    doneIdx >= 0
      ? [...base.slice(0, doneIdx), ...extras, ...base.slice(doneIdx)]
      : [...base, ...extras];

  return rework ? [...merged, rework] : merged;
}

/** Rótulo do serviço (fallback para o próprio id). */
export function serviceLabel(serviceTypeId: string): string {
  return getServiceType(serviceTypeId)?.label ?? serviceTypeId;
}

/** Ids das etapas finais (kind "done") de todos os fluxos — projeto arquivado. */
export const DONE_STAGE_IDS: string[] = Object.values(PROJECT_FLOWS).flatMap(
  (f) => f.stages.filter((s) => s.kind === "done").map((s) => s.id),
);

export function isDoneStage(stageId: string): boolean {
  return DONE_STAGE_IDS.includes(stageId);
}

/** Rótulo de uma etapa dentro de um fluxo (fallback para o id). */
export function stageLabel(flowId: ProjectFlowId, stageId: string): string {
  return (
    getFlowBoardStages(flowId).find((s) => s.id === stageId)?.label ?? stageId
  );
}

/** Mapa stageId → label de TODOS os fluxos (para exibição sem saber o fluxo). */
export const ALL_STAGE_LABELS: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const fid of PROJECT_FLOW_IDS) {
    for (const s of getFlowBoardStages(fid)) {
      if (!map[s.id]) map[s.id] = s.label;
    }
  }
  return map;
})();
