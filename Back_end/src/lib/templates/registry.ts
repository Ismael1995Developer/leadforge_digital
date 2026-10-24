/**
 * Registry central de variáveis dinâmicas para templates (`{{categoria.campo}}`)
 * — fonte única de verdade. Cada entrada tem um `get` fechado sobre o próprio
 * campo (sem navegação de propriedade em runtime): resolver uma variável é só
 * `TEMPLATE_VARIABLE_MAP.get(chave)?.get(context)`, nunca `obj[chavePartida]`.
 * Isso por si só já impede `{{__proto__.x}}`/`{{constructor.x}}`/
 * `{{process.env.SECRET}}` — essas chaves simplesmente não existem no Map, o
 * mesmo caminho de "variável desconhecida" de um typo comum.
 *
 * Catálogo inicial (auditoria da issue #232 + turno de auditoria seguinte):
 * só campos confirmados nos DTOs/models reais, nenhum sensível. Distinto do
 * mecanismo de `{{chave}}` plano do CRM (`lib/templates/variables.ts`, que
 * fica intocado) e do de `lib/contratos/template-render.ts` (idem).
 */

import { PRIORITY_LABELS } from "@backend/lib/tarefas/types";
import { todayLabel } from "./variables";

export type VariableCategory =
  | "user"
  | "task"
  | "client"
  | "project"
  | "meeting"
  | "ticket"
  | "deal"
  | "proposal"
  | "space"
  | "date";

/** Agrupamento pra UI do seletor (§4 do briefing: "Sistema" cobre space+date). */
export const CATEGORY_LABELS: Record<VariableCategory, string> = {
  user: "Usuário",
  task: "Tarefa",
  client: "Cliente",
  project: "Projeto",
  meeting: "Reunião",
  ticket: "Ticket",
  deal: "Negócio",
  proposal: "Proposta",
  space: "Sistema",
  date: "Sistema",
};

/** Formata "YYYY-MM-DD" (ou ISO datetime) como dd/mm/aaaa — mesma convenção
 *  pt-BR já usada em `todayLabel`/`contratos/template-render.ts`, sem
 *  depender de fuso (só le os dígitos, igual `nextDateStr` em shared/dates.ts). */
function formatDateLabel(iso: string): string {
  const digits = iso.slice(0, 10);
  const m = digits.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

const PROJECT_STATUS_LABELS: Record<string, string> = {
  IN_PROGRESS: "Em andamento",
  IN_REVIEW: "Em revisão",
  APPROVED: "Aprovado",
};

/** Contexto de resolução — cada categoria só existe na chave se aquele fluxo
 *  a disponibiliza (§3: disponibilidade contextual). Um campo presente com
 *  valor `null`/`undefined` é "categoria disponível, valor ainda não
 *  preenchido" (erro diferente de "categoria nem existe nesse fluxo"). */
export interface TemplateVariableContext {
  user?: { name?: string | null; email?: string | null };
  task?: {
    title?: string | null;
    description?: string | null;
    priority?: string | null;
    dueDate?: string | null;
    estimatedMinutes?: number | null;
  };
  client?: {
    companyName?: string | null;
    contactName?: string | null;
    email?: string | null;
  };
  project?: {
    name?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    status?: string | null;
  };
  meeting?: { title?: string | null; startedAt?: string | null };
  ticket?: {
    code?: string | null;
    number?: number | null;
    subject?: string | null;
    type?: string | null;
    priority?: string | null;
  };
  /** Negócio do CRM (Deal) — disponível no compose de WhatsApp do CRM
   *  (EnviarWhatsAppModal). Só os 3 campos com uso comercial real e sem
   *  dado financeiro (nunca estimatedValue/budgetMonthly aqui). */
  deal?: {
    title?: string | null;
    /** "combo/serviço de interesse" (Deal.interest) — equivalente moderno
     *  do legado `{{servico}}`. */
    interest?: string | null;
    assigneeName?: string | null;
  };
  /** Só o link público (nunca valores/condições) — equivalente moderno do
   *  legado `{{link_proposta}}`. */
  proposal?: { link?: string | null };
  space?: { name?: string | null };
  /** Nunca precisa ser passada — `date.today` resolve sempre (ver
   *  `availableCategories` abaixo), não depende de nenhum dado externo. */
  date?: Record<string, never>;
}

export interface TemplateVariableDef {
  /** Chave completa usada no placeholder: `{{<key>}}`. */
  key: string;
  category: VariableCategory;
  /** Rótulo curto pro seletor de inserção. */
  label: string;
  /** Lê e já formata o valor pra exibição (string pronta) — `null`/`undefined`
   *  quer dizer "categoria disponível, mas este campo não tem valor agora". */
  get: (ctx: TemplateVariableContext) => string | null | undefined;
}

export const TEMPLATE_VARIABLE_REGISTRY: TemplateVariableDef[] = [
  {
    key: "user.name",
    category: "user",
    label: "Nome do usuário",
    get: (c) => c.user?.name,
  },
  {
    key: "user.email",
    category: "user",
    label: "E-mail do usuário",
    get: (c) => c.user?.email,
  },

  {
    key: "task.title",
    category: "task",
    label: "Título da tarefa",
    get: (c) => c.task?.title,
  },
  {
    key: "task.description",
    category: "task",
    label: "Descrição da tarefa",
    get: (c) => c.task?.description,
  },
  {
    key: "task.priority",
    category: "task",
    label: "Prioridade da tarefa",
    get: (c) => {
      const p = c.task?.priority;
      if (p == null) return p;
      return PRIORITY_LABELS[p as keyof typeof PRIORITY_LABELS] ?? p;
    },
  },
  {
    key: "task.dueDate",
    category: "task",
    label: "Prazo da tarefa",
    get: (c) =>
      c.task?.dueDate ? formatDateLabel(c.task.dueDate) : c.task?.dueDate,
  },
  {
    key: "task.estimatedMinutes",
    category: "task",
    label: "Tempo estimado da tarefa",
    get: (c) =>
      c.task?.estimatedMinutes != null
        ? `${c.task.estimatedMinutes} min`
        : null,
  },

  {
    key: "client.companyName",
    category: "client",
    label: "Empresa do cliente",
    get: (c) => c.client?.companyName,
  },
  {
    key: "client.contactName",
    category: "client",
    label: "Nome do contato (cliente)",
    get: (c) => c.client?.contactName,
  },
  {
    key: "client.email",
    category: "client",
    label: "E-mail do cliente",
    get: (c) => c.client?.email,
  },

  {
    key: "project.name",
    category: "project",
    label: "Nome do projeto",
    get: (c) => c.project?.name,
  },
  {
    key: "project.startDate",
    category: "project",
    label: "Início do projeto",
    get: (c) =>
      c.project?.startDate
        ? formatDateLabel(c.project.startDate)
        : c.project?.startDate,
  },
  {
    key: "project.endDate",
    category: "project",
    label: "Término do projeto",
    get: (c) =>
      c.project?.endDate
        ? formatDateLabel(c.project.endDate)
        : c.project?.endDate,
  },
  {
    key: "project.status",
    category: "project",
    label: "Status do projeto",
    get: (c) => {
      const s = c.project?.status;
      if (s == null) return s;
      return PROJECT_STATUS_LABELS[s] ?? s;
    },
  },

  {
    key: "meeting.title",
    category: "meeting",
    label: "Título da reunião",
    get: (c) => c.meeting?.title,
  },
  {
    key: "meeting.startedAt",
    category: "meeting",
    label: "Data da reunião",
    get: (c) =>
      c.meeting?.startedAt
        ? formatDateLabel(c.meeting.startedAt)
        : c.meeting?.startedAt,
  },

  {
    key: "ticket.code",
    category: "ticket",
    label: "Código do ticket",
    get: (c) => c.ticket?.code,
  },
  {
    key: "ticket.number",
    category: "ticket",
    label: "Número do ticket",
    get: (c) => (c.ticket?.number != null ? String(c.ticket.number) : null),
  },
  {
    key: "ticket.subject",
    category: "ticket",
    label: "Assunto do ticket",
    get: (c) => c.ticket?.subject,
  },
  {
    key: "ticket.type",
    category: "ticket",
    label: "Tipo do ticket",
    get: (c) => c.ticket?.type,
  },
  {
    key: "ticket.priority",
    category: "ticket",
    label: "Prioridade do ticket",
    get: (c) => {
      const p = c.ticket?.priority;
      if (p == null) return p;
      return PRIORITY_LABELS[p as keyof typeof PRIORITY_LABELS] ?? p;
    },
  },

  {
    key: "deal.title",
    category: "deal",
    label: "Título do negócio",
    get: (c) => c.deal?.title,
  },
  {
    key: "deal.interest",
    category: "deal",
    label: "Serviço de interesse",
    get: (c) => c.deal?.interest,
  },
  {
    key: "deal.assigneeName",
    category: "deal",
    label: "Responsável comercial",
    get: (c) => c.deal?.assigneeName,
  },

  {
    key: "proposal.link",
    category: "proposal",
    label: "Link da proposta",
    get: (c) => c.proposal?.link,
  },

  {
    key: "space.name",
    category: "space",
    label: "Nome do espaço",
    get: (c) => c.space?.name,
  },

  {
    key: "date.today",
    category: "date",
    label: "Data de hoje",
    get: () => todayLabel(),
  },
];

export const TEMPLATE_VARIABLE_MAP: ReadonlyMap<string, TemplateVariableDef> =
  new Map(TEMPLATE_VARIABLE_REGISTRY.map((v) => [v.key, v]));

/**
 * Categorias por tipo de template (§3/§4) — fonte ÚNICA usada tanto pelo
 * seletor no editor (visual e JSON) quanto pelo contexto real de runtime
 * (`ChecklistTemplatePicker`/`startMeeting`). As duas pontas usando a mesma
 * constante é o que garante que o picker nunca ofereça uma variável que o
 * resolver depois rejeitaria como "categoria indisponível".
 */
export const CHECKLIST_VARIABLE_CATEGORIES: VariableCategory[] = [
  "user",
  "task",
  "project",
  "space",
  "date",
];

export const MEETING_VARIABLE_CATEGORIES: VariableCategory[] = [
  "user",
  "meeting",
  "space",
  "date",
];

/**
 * MessageTemplate (Central de Templates / mensagens rápidas do CRM) — só as
 * categorias com contexto REAL disponível no compose de envio
 * (EnviarWhatsAppModal): `client`/`deal`/`proposal` vêm do negócio do CRM já
 * carregado ali, `space`/`date` são sempre disponíveis. `user` (usuário
 * logado) ficou de fora porque esse fluxo hoje não busca/passa esse dado —
 * adicionar exigiria uma chamada nova (fora do escopo desta entrega). Sem
 * `contact`/`service` próprios: os campos que essas categorias cobririam já
 * existem em `client.contactName` e `deal.interest`.
 */
export const MESSAGE_TEMPLATE_VARIABLE_CATEGORIES: VariableCategory[] = [
  "client",
  "deal",
  "proposal",
  "space",
  "date",
];

/**
 * Categorias "em jogo" nesta resolução: a chave precisa existir em `context`
 * (mesmo como objeto vazio) — presença é o sinal de "este fluxo suporta essa
 * categoria", não o valor em si (§3). `date` é sempre disponível: não depende
 * de nenhum dado externo, então nunca precisa ser passada explicitamente.
 */
export function availableCategories(
  context: TemplateVariableContext,
): Set<VariableCategory> {
  const set = new Set<VariableCategory>(
    Object.keys(context) as VariableCategory[],
  );
  set.add("date");
  return set;
}

/** Variáveis do registry agrupadas por categoria, filtradas às disponíveis —
 *  é o que alimenta o seletor "Inserir variável" (§4: nunca mostrar o que o
 *  fluxo não consegue resolver). */
export function variablesForCategories(
  categories: Iterable<VariableCategory>,
): Partial<Record<VariableCategory, TemplateVariableDef[]>> {
  // Mesma regra do resolver (`availableCategories`): `date` está sempre
  // disponível, então sempre aparece no seletor, mesmo se quem chamou não
  // passou explicitamente — evita a inconsistência de esconder no picker uma
  // variável que o resolver aceitaria.
  const allowed = new Set(categories);
  allowed.add("date");
  const grouped: Partial<Record<VariableCategory, TemplateVariableDef[]>> = {};
  for (const v of TEMPLATE_VARIABLE_REGISTRY) {
    if (!allowed.has(v.category)) continue;
    (grouped[v.category] ??= []).push(v);
  }
  return grouped;
}
