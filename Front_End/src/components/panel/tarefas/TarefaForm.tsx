"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import {
  Clock,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  UserRound,
  X,
  GripVertical,
  ClipboardList,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { APPROVAL_TYPE_LABELS } from "@backend/lib/tarefas/types";
import {
  createTaskSchema,
  updateTaskSchema,
} from "@backend/lib/tarefas/validation";
import { useTaskTimerActions } from "@backend/lib/tarefas/timer-context";
import { TimerClock } from "./TimerClock";
import {
  fmtClock,
  fmtMinutes,
  combineDateAndTime,
} from "@backend/lib/tarefas/time";
import {
  addTaskRecurrence,
  describeTaskRecurrence,
} from "@backend/lib/tarefas/recurrence";
import { ChecklistTemplatePicker } from "./ChecklistTemplatePicker";
import { TaskTagPicker } from "./TaskTagPicker";
import {
  DateShortcuts,
  TASK_DATE_PRESETS,
} from "@frontend/components/ui/DateShortcuts";
import { AutoResizeTextarea } from "@frontend/components/ui/AutoResizeTextarea";
import {
  PROJECT_PLAN_STAGE_FIELD_META,
  PROJECT_PLAN_STAGE_VISUAL,
  STAGE_OUTCOME_ALLOWED,
  isStageVerdictFrozen,
  stageCompletionVerdictError,
} from "@backend/lib/planejamentos/stages";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  EXECUTORS,
  EXECUTOR_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  TASK_RECURRENCES,
  TASK_RECURRENCE_LABELS,
  TASK_CATEGORIES,
  TASK_CATEGORY_LABELS,
  TASK_WORK_CONTEXTS,
  TASK_WORK_CONTEXT_LABELS,
  TASK_STAGE_OUTCOME_LABELS,
  type TaskStatus,
  type Priority,
  type TaskDTO,
  type ChecklistItem,
  type Executor,
  type TaskType,
  type TaskCategory,
  type TaskWorkContext,
  type ProjectPlanStageCode,
  type TaskStageOutcome,
} from "@backend/lib/tarefas/types";
import {
  DEPARTAMENTOS,
  DEPARTAMENTO_LABELS,
} from "@backend/lib/vinculos/types";
import { EXECUTOR_META } from "./executors";
import { LancarHorasModal } from "./LancarHorasModal";
import { TicketOriginBlock } from "./TicketOriginBlock";
import type { TicketDetailDTO } from "@backend/lib/tickets/types";
import { getSpace } from "@backend/lib/spaces/config";
import type {
  KanbanColumn,
  SpaceAccent,
  SpaceId,
} from "@backend/lib/spaces/config";
import { StartMeetingModal } from "@frontend/components/panel/reunioes/StartMeetingModal";
import type {
  MeetingDTO,
  MeetingTemplateDTO,
} from "@backend/lib/reunioes/types";
import { Modal } from "@frontend/components/panel/Modal";
import { COMPLETION_REPORT_MAX } from "@backend/lib/tarefas/completion-report";
import { useEquipe } from "@frontend/components/panel/shared/panel-queries";

interface ClientOption {
  id: string;
  companyName: string;
}

interface FormValues {
  title: string;
  description: string;
  clientId: string;
  assigneeId: string;
  status: TaskStatus;
  priority: Priority;
  type: TaskType;
  recurrence: string;
  dueDate: string;
  /** HH:MM — só relevante quando `recurrence` está ativo (Fase 9). Combinado
   *  com `dueDate` no submit via combineDateAndTime; o Prazo em si continua
   *  um <input type="date"> comum pra qualquer tarefa. */
  recurrenceTime: string;
  nextAction: string;
  nextActionAt: string;
  outcome: string;
  /** Veredito estruturado da fase (Rodada 3) — só existe de fato em QA/Beta;
   *  "" nas demais etapas e em Task avulsa (nunca enviado nesse caso). */
  stageOutcome: TaskStageOutcome | "";
  estimatedH: string;
  estimatedM: string;
  category: TaskCategory | "";
  departamento: string;
  projectName: string;
  workContext: TaskWorkContext | "";
}

/**
 * Valor inicial de `stageOutcome` (Rodada 3): se já há um veredito
 * persistido, usa ele. Senão, numa etapa que ACEITA veredito (QA/Beta),
 * começa em PENDING — o select nunca fica "sem seleção" num campo que, ali,
 * é sempre um dos 3 valores válidos. Fora de QA/Beta, "" (o bloco nem
 * aparece, então não há o que selecionar).
 */
function defaultStageOutcome(
  stageCode: ProjectPlanStageCode | null | undefined,
  current: TaskStageOutcome | null | undefined,
): TaskStageOutcome | "" {
  if (current) return current;
  return stageCode && STAGE_OUTCOME_ALLOWED[stageCode] ? "PENDING" : "";
}

function dtoToForm(t: TaskDTO): FormValues {
  const em = t.estimatedMinutes ?? 0;
  return {
    title: t.title,
    description: t.description ?? "",
    clientId: t.clientId ?? "",
    assigneeId: t.assigneeId ?? "",
    status: t.status,
    priority: t.priority,
    type: t.type,
    recurrence: t.recurrence ?? "",
    dueDate: t.dueDate ? t.dueDate.slice(0, 10) : "",
    recurrenceTime:
      t.recurrence && t.dueDate ? t.dueDate.slice(11, 16) : "09:00",
    nextAction: t.nextAction ?? "",
    nextActionAt: t.nextActionAt ? t.nextActionAt.slice(0, 10) : "",
    outcome: t.outcome ?? "",
    stageOutcome: defaultStageOutcome(t.projectPlanStageCode, t.stageOutcome),
    estimatedH: em > 0 ? String(Math.floor(em / 60)) : "",
    estimatedM: em > 0 ? String(em % 60) : "",
    category: t.category ?? "",
    departamento: t.departamento ?? "",
    projectName: t.projectName ?? "",
    workContext: t.workContext ?? "",
  };
}

const EMPTY: FormValues = {
  title: "",
  description: "",
  clientId: "",
  assigneeId: "",
  status: "BACKLOG",
  priority: "MEDIUM",
  type: "TASK",
  recurrence: "",
  dueDate: "",
  recurrenceTime: "09:00",
  nextAction: "",
  nextActionAt: "",
  outcome: "",
  stageOutcome: "",
  estimatedH: "",
  estimatedM: "",
  category: "",
  departamento: "",
  projectName: "",
  workContext: "",
};

interface TarefaFormProps {
  initial?: TaskDTO;
  defaultStatus?: TaskStatus;
  statusOptions: KanbanColumn[];
  showClients?: boolean;
  showAssignee?: boolean;
  /** Exibe os campos "Categoria" e "Departamento". Default `true`; desligado
   *  em espaços operacionais sem essa classificação (ex.: MyFamily). */
  showTaskCategoryFields?: boolean;
  /** Exibe atalhos de prazo (Hoje/Amanhã/3/5/7/15 dias/Personalizado) perto
   *  do campo "Prazo". Default `false` — o campo continua só o date picker
   *  nos demais espaços. */
  showTaskDateShortcuts?: boolean;
  /** PR12 — exibe o seletor "Contexto da tarefa" (Interna/Comercial/
   *  Cliente) e o torna obrigatório na CRIAÇÃO; "Cliente" também torna o
   *  campo Client obrigatório. Espelha `space.requireClientForOperationalTasks`
   *  — passado pelo componente pai (`TarefasBoard`), nunca inferido daqui
   *  (o backend continua a autoridade real, isto é só UX). Default `false`
   *  — nenhum outro espaço muda de comportamento. */
  requireWorkContext?: boolean;
  /** Usuário logado — vira o responsável padrão ao criar (ex.: MyFamily, onde
   *  o responsável é sempre quem está operando). */
  currentUserId?: string;
  /** Nome do usuário logado — carimbado em itens de checklist marcados aqui. */
  currentUserName?: string;
  /** Espaço ativo — necessário pro botão "Lançar horas" (executor precisa
   *  pertencer a este Space; mesma regra do backend). */
  space?: SpaceId;
  /** Status "concluído" do board deste espaço (`space.board.doneStatuses`) —
   *  habilita o botão "Concluir tarefa" e o bloqueio de somente-leitura
   *  (MyFamily) quando a tarefa já está num desses status. Ausente/vazio =
   *  botão de concluir não aparece (mesmo comportamento de hoje). */
  doneStatuses?: TaskStatus[];
  /** Cria a tarefa já vinculada a este ProjectPlan (botão "+ Nova tarefa" do
   *  detalhe do planejamento) — só tem efeito na CRIAÇÃO (`!isEdit`); o
   *  backend valida de novo e deriva `projectName` de `ProjectPlan.name`
   *  (createTask/resolveProjectPlanLink), nunca confia neste valor sozinho.
   *  `projectPlanName` é só exibição — substitui o campo livre "Projeto" por
   *  um texto fixo, já que o que for digitado ali seria ignorado mesmo. */
  projectPlanId?: string;
  projectPlanName?: string;
  /** Etapa do projeto (área Projetos) — só na CRIAÇÃO e só com
   *  `projectPlanId`; o backend valida que a etapa é desse projeto. */
  projectPlanStageId?: string;
  /** `code`/label ATUAL da etapa acima (Rodada 2) — só quem cria já sabe
   *  (`ProjetoDetalheView` resolve de `detail.stages`, que tem o code de
   *  verdade). Na EDIÇÃO isto nunca é necessário: `initial.projectPlanStageCode`/
   *  `projectPlanStageLabel` já vêm resolvidos pelo backend
   *  (`attachProjectPlanStageInfo`), qualquer que seja a origem do edit
   *  (Kanban direto ou `?taskId=` a partir da aba Tarefas do projeto). */
  projectPlanStageCode?: ProjectPlanStageCode;
  projectPlanStageLabel?: string;
  /** Cliente ATUAL do projeto (Rodada 3, §4) — só CRIAÇÃO; `ProjetoDetalheView`
   *  já tem `detail.project.client` em mãos. Na EDIÇÃO vem sempre de
   *  `initial.projectPlanClientName` (resolvido ao vivo pelo backend,
   *  `attachProjectPlanClientInfo` — nunca uma cópia). `undefined` = projeto
   *  interno, sem cliente. */
  projectPlanClientName?: string;
  /** Reteste explícito (Rodada 4, §7) — só CRIAÇÃO. Pré-preenche o form
   *  normal a partir da tentativa anterior (título sugerido, descrição e
   *  checklist como ponto de partida). Nunca copia veredito, evidência
   *  (`outcome`) nem tempo. Nada é gravado até o usuário salvar. */
  retestOf?: {
    id: string;
    title: string;
    description: string | null;
    checklist: ChecklistItem[];
  };
  /** Só admin pode lançar hora de terceiro no modal "Lançar horas". */
  isAdmin?: boolean;
  /** Cor de destaque do espaço (botões do modal de modelo de checklist). */
  accent?: SpaceAccent;
  onSuccess: (task: TaskDTO) => void;
  onCancel: () => void;
  /** "Iniciar Kickoff" (PR11, correção pós-#294 item 14): chamado depois
   *  que a Meeting é criada com sucesso, SEMPRE (independente do sucesso
   *  da conclusão automática da Task de agendamento) — quem chama decide
   *  como abrir a sala (`MeetingRoomModal`). Precisa viver no componente
   *  PAI (ex.: `TarefasBoard`), nunca em estado local deste form: o
   *  próprio `onSuccess` acima pode desmontar este componente ANTES desta
   *  chamada acontecer (a Task concluiu, o modal de edição fechou), e a
   *  sala precisa continuar aberta/rodando mesmo assim. */
  onKickoffMeetingStarted?: (
    meeting: MeetingDTO,
    template: MeetingTemplateDTO | undefined,
  ) => void;
}

const DEFAULT_ACCENT: SpaceAccent = {
  badge: "from-orange-500 to-orange-400",
  text: "text-orange-400",
  dot: "bg-orange-400",
};

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";
const smallInputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";

export function TarefaForm({
  initial,
  defaultStatus,
  statusOptions,
  showClients = true,
  showAssignee = false,
  showTaskCategoryFields = true,
  showTaskDateShortcuts = false,
  requireWorkContext = false,
  currentUserId,
  currentUserName,
  space,
  doneStatuses,
  projectPlanId,
  projectPlanName,
  projectPlanStageId,
  projectPlanStageCode,
  projectPlanStageLabel,
  projectPlanClientName,
  retestOf,
  isAdmin = false,
  accent = DEFAULT_ACCENT,
  onSuccess,
  onCancel,
  onKickoffMeetingStarted,
}: TarefaFormProps) {
  const isEdit = Boolean(initial);
  // Somente-leitura após concluída é regra do MyFamily (Integridade da
  // Execução de Task) — o backend só REJEITA update normal nesse Space (ver
  // updateTask/moveTask); nos demais, editar/reabrir uma tarefa concluída
  // continua permitido, então a UI não pode travar os campos ali.
  const isConcluded = Boolean(
    initial && doneStatuses?.includes(initial.status),
  );
  const isLocked = space === "myfamily" && isConcluded;

  // Contexto de projeto (Rodada 2 — Tasks orientadas às etapas do Projeto).
  // EDIÇÃO: vem sempre de `initial` (já resolvido pelo backend, qualquer que
  // seja a origem do edit). CRIAÇÃO: vem das props que `ProjetoDetalheView`
  // passa (`initial` é undefined ali, então o `??` cai pras props sem
  // precisar de `isEdit` explícito). Task avulsa: os quatro ficam `null`, e
  // todo comportamento abaixo cai no padrão de sempre.
  const effectiveProjectPlanId =
    initial?.projectPlanId ?? projectPlanId ?? null;
  const effectiveStageCode =
    initial?.projectPlanStageCode ?? projectPlanStageCode ?? null;
  const effectiveStageLabel =
    initial?.projectPlanStageLabel ?? projectPlanStageLabel ?? null;
  const effectiveProjectName = initial?.projectName ?? projectPlanName ?? null;
  // §4: SEMPRE resolvido ao vivo (nunca copiado) — herda o valor ATUAL do
  // ProjectPlan. `null` cobre tanto "projeto interno, sem cliente" quanto
  // "Task avulsa" (não faz diferença aqui: o bloco inteiro já não aparece
  // pra Task avulsa, por não ter `effectiveProjectPlanId`).
  const effectiveClientName =
    initial?.projectPlanClientName ?? projectPlanClientName ?? null;
  const stageFieldMeta = effectiveStageCode
    ? PROJECT_PLAN_STAGE_FIELD_META[effectiveStageCode]
    : null;
  const stageOutcomeOptions = effectiveStageCode
    ? (STAGE_OUTCOME_ALLOWED[effectiveStageCode] ?? null)
    : null;

  const [concluding, setConcluding] = useState(false);
  // Chamado de origem, lido pelo TicketOriginBlock: o controle de tempo
  // mostra a estimativa da triagem ao lado da estimativa da tarefa.
  const [originTicket, setOriginTicket] = useState<TicketDetailDTO | null>(
    null,
  );
  const [showCompletionReportModal, setShowCompletionReportModal] =
    useState(false);
  const [completionReportDraft, setCompletionReportDraft] = useState("");
  const [completionReportError, setCompletionReportError] = useState<
    string | null
  >(null);
  // C2.2: tarefa criada numa etapa do projeto nasce obrigatória para
  // concluir a etapa (desmarcável = tarefa auxiliar). O backend só grava
  // true quando a etapa é válida para o projeto.
  const [requiredForStage, setRequiredForStage] = useState(true);
  const [isCritical, setIsCritical] = useState(initial?.isCritical ?? false);
  const showCriticalToggle =
    Boolean(effectiveProjectPlanId) && !initial?.ticketId;
  const [serverError, setServerError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const { team } = useEquipe({ enabled: Boolean(showAssignee) });
  const [checklist, setChecklist] = useState<ChecklistItem[]>(
    initial?.checklist ??
      // Reteste: a checklist da tentativa anterior é só ponto de partida —
      // nenhum item nasce marcado nem com autoria da tentativa anterior.
      retestOf?.checklist.map((item) => ({ text: item.text, done: false })) ??
      [],
  );
  const [newItem, setNewItem] = useState("");
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [showLancarHoras, setShowLancarHoras] = useState(false);
  // "Iniciar Kickoff" (PR11) — só pra Task de Kickoff (ver `isKickoffTask`
  // abaixo). `kickoffTemplates` é carregado sob demanda (só quando o botão é
  // clicado, nunca no load do formulário inteiro). `kickoffLocked` desabilita
  // o botão pelo resto desta sessão do formulário depois de uma falha ao
  // concluir a Task (a Meeting já foi criada — nunca tenta de novo, nunca
  // desfaz; só a conclusão automática falhou e vira pendência manual).
  const [showKickoffMeeting, setShowKickoffMeeting] = useState(false);
  const [kickoffTemplates, setKickoffTemplates] = useState<
    MeetingTemplateDTO[] | null
  >(null);
  const [kickoffWarning, setKickoffWarning] = useState<string | null>(null);
  const [kickoffLocked, setKickoffLocked] = useState(false);
  // Tempo realizado é sempre backend-driven — após um lançamento manual,
  // reflete o total recalculado devolvido na resposta (Fase 8.7), sem
  // recarregar a tarefa inteira nem esperar o board reabrir o modal.
  const [trackedSecondsOverride, setTrackedSecondsOverride] = useState<
    number | null
  >(null);

  const timer = useTaskTimerActions();
  const [executor, setExecutor] = useState<Executor>("HUMAN");
  const running = Boolean(initial?.id) && timer.isRunning(initial!.id);
  const runningExecutor = initial?.id ? timer.executorOf(initial.id) : null;
  const liveTotal = initial?.id ? timer.totalOf(initial.id) : undefined;
  const stoppedSeconds =
    trackedSecondsOverride ?? liveTotal ?? initial?.trackedSeconds ?? 0;

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    getValues,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: initial
      ? dtoToForm(initial)
      : {
          ...EMPTY,
          status: defaultStatus ?? statusOptions[0]?.status ?? "BACKLOG",
          stageOutcome: defaultStageOutcome(projectPlanStageCode, null),
          ...(retestOf
            ? {
                title: `Reteste: ${retestOf.title}`.slice(0, 200),
                description: retestOf.description ?? "",
              }
            : {}),
        },
  });

  // Registro do campo de prazo extraído (em vez do spread inline
  // `{...register("dueDate")}`) pra poder mesclar o `ref` do react-hook-form
  // com uma ref própria — usada pelo botão "Personalizado" dos atalhos de
  // prazo pra focar o date picker nativo.
  const dueDateRegister = register("dueDate");
  const dueDateInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!showClients) return;
    fetch("/api/painel/clientes?all=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.clients) {
          setClients(
            j.clients.map((c: { id: string; companyName: string }) => ({
              id: c.id,
              companyName: c.companyName,
            })),
          );
        }
      })
      .catch(() => {});
  }, [showClients]);

  // Ao CRIAR, responsável padrão = usuário logado (ex.: MyFamily, onde
  // sempre é a própria pessoa) — desde que ainda não tenha seleção. A equipe
  // vem do cache do painel (`useEquipe`, Feature-045.3).
  useEffect(() => {
    if (
      showAssignee &&
      !isEdit &&
      currentUserId &&
      !getValues("assigneeId") &&
      team.some((m) => m.id === currentUserId)
    ) {
      setValue("assigneeId", currentUserId);
    }
  }, [team, showAssignee, isEdit, currentUserId, getValues, setValue]);

  const addChecklistItem = () => {
    const text = newItem.trim();
    if (!text) return;
    setChecklist((prev) => [...prev, { text, done: false }]);
    setNewItem("");
  };

  // Marcar/desmarcar carimba (ou limpa) quem concluiu e quando — só quando a
  // estrutura atual permite auditoria (usuário logado conhecido).
  const toggleChecklistItem = (i: number) => {
    setChecklist((prev) =>
      prev.map((it, idx) => {
        if (idx !== i) return it;
        const done = !it.done;
        return {
          ...it,
          done,
          completedById: done ? (currentUserId ?? null) : null,
          completedByName: done ? (currentUserName ?? null) : null,
          completedAt: done ? new Date().toISOString() : null,
        };
      }),
    );
  };

  const moveChecklistItem = (i: number, dir: -1 | 1) => {
    setChecklist((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const applyChecklistTemplate = (
    items: ChecklistItem[],
    mode: "replace" | "append",
  ) => {
    setChecklist((prev) => (mode === "replace" ? items : [...prev, ...items]));
  };

  /**
   * Valida o formulário e monta o payload do POST/PATCH — o mesmo para
   * "Salvar" e para "Concluir" (que só sobrescreve o status e, com Ticket,
   * acrescenta o parecer). Devolve `null` com os erros já na tela quando
   * algo não passa; nada é enviado nesse caso.
   */
  const buildPayload = (
    values: FormValues,
    conclusion?: { status: TaskStatus; completionReport?: string },
  ) => {
    const estimatedMinutes =
      (parseInt(values.estimatedH || "0", 10) || 0) * 60 +
      (parseInt(values.estimatedM || "0", 10) || 0);

    // Recorrência ativa exige prazo (Fase 9 — sem ele o backend não tem de
    // onde ancorar dia da semana/mês + horário). Checagem client-side só
    // poupa o round-trip; o backend valida de novo (autoridade).
    if (values.recurrence && !values.dueDate) {
      setError("dueDate", {
        message: "Defina o prazo para ativar a recorrência.",
      });
      return null;
    }
    // PR12: "Contexto da tarefa" é obrigatório na CRIAÇÃO nos espaços com a
    // política ligada; "Cliente" torna o Client também obrigatório. Checagem
    // client-side só poupa o round-trip — `createTask`/`updateTask`
    // continuam a autoridade real (ver `requiresClientForTask`).
    if (requireWorkContext && !isEdit && !values.workContext) {
      setError("workContext", {
        message: "Selecione o contexto da tarefa.",
      });
      return null;
    }
    if (values.workContext === "CLIENT_OPERATIONAL" && !values.clientId) {
      setError("clientId", {
        message: "Selecione o cliente para uma tarefa operacional.",
      });
      return null;
    }
    // Recorrência ativa: combina Prazo + Horário numa data+hora só (Fase 9).
    // Sem recorrência, `dueDate` continua exatamente como antes (data pura,
    // meia-noite) — nenhuma tarefa não-recorrente muda de comportamento.
    const dueDate = values.recurrence
      ? (combineDateAndTime(values.dueDate, values.recurrenceTime) ??
        values.dueDate)
      : values.dueDate;

    const payload = {
      title: values.title,
      description: values.description,
      clientId: values.clientId,
      assigneeId: values.assigneeId,
      status: conclusion?.status ?? values.status,
      priority: values.priority,
      type: values.type,
      recurrence: values.recurrence,
      dueDate,
      nextAction: values.nextAction,
      nextActionAt: values.nextActionAt,
      outcome: values.outcome,
      stageOutcome: values.stageOutcome,
      checklist,
      tags,
      estimatedMinutes: estimatedMinutes > 0 ? estimatedMinutes : null,
      ...(showCriticalToggle ? { isCritical } : {}),
      category: values.category,
      departamento: values.departamento,
      projectName: values.projectName,
      workContext: values.workContext || undefined,
      // Só na CRIAÇÃO — updateTaskSchema não aceita projectPlanId (ver
      // lib/tarefas/validation.ts). O backend deriva projectName de
      // ProjectPlan.name de qualquer forma; o que foi digitado acima é
      // ignorado quando isto está presente.
      ...(!isEdit && projectPlanId
        ? {
            projectPlanId,
            ...(projectPlanStageId
              ? {
                  projectPlanStageId,
                  // Reteste é sempre obrigatório (o backend força também).
                  requiredForStageCompletion: retestOf
                    ? true
                    : requiredForStage,
                  ...(retestOf ? { retestOfTaskId: retestOf.id } : {}),
                }
              : {}),
          }
        : {}),
      ...(conclusion?.completionReport !== undefined
        ? { completionReport: conclusion.completionReport }
        : {}),
    };

    const schema = isEdit ? updateTaskSchema : createTaskSchema;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      let shown = false;
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === "string" && key in EMPTY) {
          setError(key as keyof FormValues, { message: issue.message });
          shown = true;
        }
      }
      // Erros em campos fora do form controlado (checklist, tags) não têm
      // onde aparecer inline — cai no aviso genérico pra não falhar em silêncio.
      if (!shown) {
        setServerError(parsed.error.issues[0]?.message ?? "Dados inválidos.");
      }
      return null;
    }
    return parsed.data;
  };

  const onSubmit = async (values: FormValues) => {
    setServerError(null);

    // Salvar NÃO é parar o cronômetro: TaskActiveSession é persistida no
    // backend (sobrevive a reload/troca de dispositivo) e o PATCH desta
    // tela nunca toca nela — não há "segundos a perder" aqui. Só a ação
    // explícita "Concluir tarefa" (handleConclude) ou os controles de
    // pausar/parar do próprio cronômetro encerram a sessão.
    const data = buildPayload(values);
    if (!data) return;

    try {
      const res = await fetch(
        isEdit ? `/api/painel/tarefas/${initial!.id}` : "/api/painel/tarefas",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar tarefa");
      onSuccess(json.task);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao salvar");
    }
  };

  /**
   * Payload de "Concluir tarefa": TODO o formulário (os mesmos campos de
   * "Salvar") com o status concluído — concluir sem ter clicado antes em
   * "Salvar alterações" não pode perder o que foi digitado, porque depois de
   * concluída a tarefa pode ficar somente leitura (MyFamily). Devolve `null`
   * com o erro já na tela quando algo não passa.
   */
  const prepareConclude = (values: FormValues, completionReport?: string) => {
    if (!initial?.id || !doneStatuses?.length) return null;
    setServerError(null);
    // Rodada 4, §5: em QA/Beta o veredito selecionado vai NO MESMO PATCH da
    // conclusão — escolher "Reprovado" e clicar "Concluir" nunca pode
    // concluir sem gravar o veredito. Checagem local só poupa o round-trip;
    // o backend (updateTask) é a autoridade.
    const verdict = stageOutcomeOptions
      ? values.stageOutcome || null
      : undefined;
    const verdictError = stageCompletionVerdictError(
      effectiveStageCode,
      initial.requiredForStageCompletion,
      verdict,
    );
    if (verdictError) {
      setServerError(verdictError);
      return null;
    }
    return buildPayload(values, {
      status: doneStatuses[0],
      completionReport,
    });
  };

  /**
   * "Concluir tarefa" = salvar + concluir num único PATCH. O backend
   * (updateTask) grava os campos e a conclusão na mesma transação — junto
   * com fechar a TaskActiveSession ativa (se houver), consolidar o tempo em
   * TaskTimeEntry, carimbar completedAt e (no MyFamily) travar a tarefa pra
   * somente-leitura: ou tudo persiste, ou nada.
   *
   * Task vinculada a Ticket: abre modal de parecer antes do PATCH.
   */
  const submitConclude = async (
    payload: NonNullable<ReturnType<typeof prepareConclude>>,
  ) => {
    if (!initial?.id || !doneStatuses?.length) return;
    setConcluding(true);
    try {
      const res = await fetch(`/api/painel/tarefas/${initial.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        // 409 pode ser "já concluída" (duplo clique, retry de rede após
        // resposta perdida, outra aba) — aí a UI só reflete o estado atual
        // em vez de um erro assustador por algo que já deu certo. Mas 409
        // também é chamado não liberado para execução, veredito congelado…:
        // relê a tarefa e só fecha se ela está mesmo concluída; senão mostra
        // o erro e mantém o formulário aberto, com o que foi digitado.
        if (res.status === 409) {
          const current = await fetch(`/api/painel/tarefas/${initial.id}`)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          const task = (current as { task?: TaskDTO } | null)?.task;
          if (task && doneStatuses.includes(task.status)) {
            setShowCompletionReportModal(false);
            onSuccess(task);
            return;
          }
        }
        throw new Error(json?.error || "Erro ao concluir tarefa");
      }
      const json = await res.json();
      // Sincroniza o cronômetro local: o backend já fechou a sessão ativa
      // (se havia) dentro da mesma transação da conclusão — este stop() é
      // só pra o widget de timer local refletir isso na hora, sem esperar a
      // reconciliação periódica de 60s (ver timer-context.tsx). Idempotente
      // no servidor (stopTimerSession sem sessão ativa só devolve
      // stopped: false), então nunca duplica nem falha por já estar fechada.
      if (running) await timer.stop(initial.id);
      setShowCompletionReportModal(false);
      onSuccess(json.task);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : "Erro ao concluir");
      setCompletionReportError(
        e instanceof Error ? e.message : "Erro ao concluir",
      );
    } finally {
      setConcluding(false);
    }
  };

  // Valida o formulário inteiro ANTES de pedir o parecer: o modal só abre
  // quando a conclusão de fato vai poder ser gravada.
  const handleConclude = handleSubmit(async (values) => {
    if (!initial?.id || !doneStatuses?.length) return;
    const payload = prepareConclude(values);
    if (!payload) return;
    if (initial.ticketId) {
      setCompletionReportDraft("");
      setCompletionReportError(null);
      setShowCompletionReportModal(true);
      return;
    }
    await submitConclude(payload);
  });

  const handleConfirmCompletionReport = async () => {
    const report = completionReportDraft.trim();
    if (!report) {
      setCompletionReportError(
        "Informe o parecer da execução para concluir a tarefa vinculada ao chamado.",
      );
      return;
    }
    if (report.length > COMPLETION_REPORT_MAX) {
      setCompletionReportError(
        `Parecer muito longo (máx. ${COMPLETION_REPORT_MAX} caracteres).`,
      );
      return;
    }
    setCompletionReportError(null);
    const payload = prepareConclude(getValues(), report);
    if (!payload) {
      setCompletionReportError(
        "Revise os campos destacados no formulário e tente de novo.",
      );
      return;
    }
    await submitConclude(payload);
  };

  /**
   * "Iniciar Kickoff" (PR11): só aparece na Task de agendamento que
   * `ensureKickoffTask` cria — nunca por título (auditoria PR11 §10). A
   * origem estruturada (`contractId`/`proposalId`) é a mesma âncora de
   * idempotência do backend; uma Task MEETING manual sem essa origem nunca
   * mostra este botão.
   */
  const isKickoffTask = Boolean(
    initial &&
    initial.type === "MEETING" &&
    initial.clientId &&
    (initial.contractId || initial.proposalId),
  );
  const showKickoffButton = isKickoffTask && !isConcluded && !isLocked;

  /**
   * Correção final #2, item 6: contexto travado server-side (`contractId`
   * sempre, `proposalId` + `workContext` já persistido — ver
   * `resolveEffectiveWorkContext`) nunca é reclassificável via PATCH, então
   * o seletor nem deveria sugerir que é. Puramente cosmético — o backend
   * continua sendo a autoridade real mesmo se este cálculo divergir dele.
   */
  const workContextLocked = Boolean(
    isEdit &&
    initial &&
    (initial.contractId || initial.proposalId) &&
    initial.workContext,
  );

  const handleOpenKickoffMeeting = async () => {
    setKickoffWarning(null);
    if (!kickoffTemplates) {
      try {
        const res = await fetch("/api/painel/reunioes/templates");
        const json = res.ok ? await res.json() : {};
        setKickoffTemplates(json.templates ?? []);
      } catch {
        setKickoffTemplates([]);
      }
    }
    setShowKickoffMeeting(true);
  };

  /**
   * Ao suceder o início da Meeting (correção pós-#294, item 14): 1) trava
   * o botão IMEDIATAMENTE — nunca inicia uma 2ª Meeting pra mesma Task,
   * mesmo que a sala não abra ou a conclusão falhe; 2) tenta concluir a
   * Task de agendamento no MESMO gesto (auditoria PR11 §11) — chamada
   * separada e sequencial, nunca dentro da mesma transação da Meeting (que
   * já commitou); 3) INDEPENDENTE do resultado da conclusão, abre a sala
   * da Meeting via `onKickoffMeetingStarted` (item 14) — o callback vive
   * no componente pai porque `onSuccess` (passo 2, se bem-sucedido) pode
   * desmontar ESTE componente antes do passo 3 rodar, e a sala precisa
   * continuar existindo mesmo assim. Se a conclusão falhar, NUNCA desfaz a
   * Meeting: só avisa e deixa a conclusão manual disponível ("Concluir
   * tarefa").
   */
  const handleKickoffMeetingStarted = async (meetingId: string) => {
    setShowKickoffMeeting(false);
    setKickoffLocked(true);

    if (initial?.id && doneStatuses?.length) {
      try {
        const res = await fetch(`/api/painel/tarefas/${initial.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: doneStatuses[0] }),
        });
        if (res.status === 409) {
          onSuccess(initial);
        } else if (!res.ok) {
          throw new Error("falha ao concluir a tarefa de kickoff");
        } else {
          const json = await res.json();
          onSuccess(json.task);
        }
      } catch {
        setKickoffWarning(
          "Kickoff iniciado, mas a tarefa de agendamento não foi concluída automaticamente.",
        );
      }
    }

    if (onKickoffMeetingStarted) {
      try {
        const res = await fetch(`/api/painel/reunioes/${meetingId}`);
        if (res.ok) {
          const json = await res.json();
          const meeting = json.meeting as MeetingDTO;
          const template = kickoffTemplates?.find(
            (t) => t.ref === meeting.templateRef,
          );
          onKickoffMeetingStarted(meeting, template);
        }
      } catch {
        // Sala não abriu automaticamente — a Meeting já existe/está
        // rodando no backend independente disso; o operador ainda
        // consegue abri-la manualmente pela aba Reuniões.
      }
    }
  };

  const doneCount = checklist.filter((i) => i.done).length;

  // Prévia da recorrência (Fase 9) — mesmas funções puras do backend
  // (addTaskRecurrence/describeTaskRecurrence), então o CÁLCULO mostrado
  // aqui é exatamente o que o servidor vai fazer ao salvar; o backend
  // permanece a autoridade (recalcula tudo de novo, nunca confia neste
  // preview). A âncora da prévia é construída direto dos dígitos digitados
  // (Date.UTC), não via combineDateAndTime (que interpreta em hora LOCAL do
  // navegador) — addTaskRecurrence/describeTaskRecurrence leem componentes
  // UTC, então usar a conversão local aqui faria a prévia mostrar um
  // horário deslocado do fuso em qualquer navegador fora de UTC (ex.:
  // digitar 08:30 exibiria 11:30 em UTC-3). O valor realmente ENVIADO ao
  // salvar continua vindo de combineDateAndTime (conversão local→UTC de
  // verdade) em onSubmit — só a prévia usa este atalho, puramente de exibição.
  const watchedRecurrence = watch("recurrence");
  const watchedDueDate = watch("dueDate");
  const watchedRecurrenceTime = watch("recurrenceTime");
  const recurrencePreview = useMemo(() => {
    if (!watchedRecurrence || !watchedDueDate || !watchedRecurrenceTime) {
      return null;
    }
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(watchedDueDate);
    const timeMatch = /^(\d{2}):(\d{2})$/.exec(watchedRecurrenceTime);
    if (!dateMatch || !timeMatch) return null;
    const [, y, m, d] = dateMatch;
    const [, hh, mm] = timeMatch;
    const base = new Date(
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm)),
    );
    const cadence = watchedRecurrence as
      "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";
    const next = addTaskRecurrence(base, cadence, base);
    return {
      applicable: describeTaskRecurrence(cadence, base),
      next: next.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }),
    };
  }, [watchedRecurrence, watchedDueDate, watchedRecurrenceTime]);

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {initial?.ticketId && (
        <TicketOriginBlock
          ticketId={initial.ticketId}
          ticketCode={initial.ticketCode}
          onTicketLoaded={setOriginTicket}
        />
      )}
      {isLocked && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-sm text-emerald-200">
          <Lock className="h-4 w-4 shrink-0" />
          <span>
            Tarefa concluída — somente leitura. Para trabalho adicional, crie
            uma nova tarefa.
          </span>
        </div>
      )}
      {/* `display: contents` = o fieldset desabilita todo campo/botão nativo
       *  descendente (inputs, selects, botões — inclusive dentro do
       *  checklist/tags) sem participar do layout flex/grid do form. Único
       *  ponto de bloqueio de UI, em vez de `disabled` espalhado em cada
       *  campo — mais fácil de auditar e impossível de esquecer um campo. */}
      <fieldset disabled={isLocked} className="contents">
        <div>
          <label className={labelCls} htmlFor="title">
            Título *
          </label>
          <input
            id="title"
            className={inputCls}
            placeholder="Ex.: Criar campanha de Dia das Mães"
            {...register("title")}
          />
          {errors.title && (
            <p className="mt-1 text-xs text-red-400">{errors.title.message}</p>
          )}
        </div>

        {/* Contexto do projeto (Rodada 2 §4; Cliente adicionado na Rodada 3)
         *  — tudo só leitura, herdado do ProjectPlan. Cliente NUNCA vira um
         *  select aqui: seria prometer um vínculo próprio da Task que não
         *  existe — o cliente é sempre o do PROJETO, buscado ao vivo
         *  (`projectPlanClientName`/`attachProjectPlanClientInfo`), nunca
         *  copiado; se o cliente do projeto mudar, o próximo load da Task já
         *  reflete sozinho. Aparece em QUALQUER Space (inclusive MyFamily —
         *  onde o ProjectPlan de verdade existe): é contexto de projeto, não
         *  o bloco simplificado de MyFamily (nextAction/outcome), que
         *  continua regido à parte. */}
        {effectiveProjectPlanId && (
          <div className="rounded-xl border border-violet-400/20 bg-violet-500/5 p-3">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
                  Projeto
                </p>
                <p className="text-sm text-white">
                  {effectiveProjectName ?? "Planejamento vinculado"}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
                  Cliente
                </p>
                <p className="text-sm text-white">
                  {effectiveClientName ?? "Sem cliente"}
                </p>
              </div>
              {effectiveStageLabel && (
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-navy-100/40">
                    Etapa
                  </p>
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      effectiveStageCode
                        ? PROJECT_PLAN_STAGE_VISUAL[effectiveStageCode]
                            .badgeClassName
                        : "bg-white/5 text-navy-100/70"
                    }`}
                  >
                    {effectiveStageLabel}
                  </span>
                </div>
              )}
            </div>
            {/* Cadeia de reteste (Rodada 4, §9) — navegação pela UI de
             *  sempre (`?taskId=` abre a Task no Kanban). Nada aqui apaga ou
             *  esconde a tentativa anterior: ela continua evidência. */}
            {(retestOf || initial?.retestOfTaskId) && (
              <p className="mt-2 text-xs text-navy-100/60">
                Reteste de{" "}
                <a
                  href={`/dashboard/tarefas?taskId=${retestOf?.id ?? initial?.retestOfTaskId}`}
                  className="text-violet-200 underline hover:text-white"
                >
                  {retestOf?.title ??
                    initial?.retestOfTaskTitle ??
                    "tentativa anterior"}
                </a>
              </p>
            )}
            {initial?.activeRetestTaskId && (
              <p className="mt-2 text-xs text-amber-200">
                {effectiveStageCode === "BETA"
                  ? "Nova homologação criada"
                  : "Substituído por reteste"}{" "}
                —{" "}
                <a
                  href={`/dashboard/tarefas?taskId=${initial.activeRetestTaskId}`}
                  className="underline hover:text-white"
                >
                  abrir tentativa vigente
                </a>
              </p>
            )}
          </div>
        )}

        <div>
          <label className={labelCls} htmlFor="description">
            {stageFieldMeta?.descriptionLabel ?? "Descrição"}
          </label>
          <AutoResizeTextarea
            id="description"
            className={inputCls}
            placeholder={
              stageFieldMeta?.descriptionHelper ?? "Detalhes da tarefa..."
            }
            {...register("description")}
          />
        </div>

        <div
          className={`grid grid-cols-1 gap-4 ${showTaskCategoryFields ? "sm:grid-cols-3" : "sm:grid-cols-1"}`}
        >
          {showTaskCategoryFields && (
            <div>
              <label className={labelCls} htmlFor="category">
                Categoria
              </label>
              <select
                id="category"
                className={inputCls}
                {...register("category")}
              >
                <option value="" className="bg-navy-950">
                  Sem categoria
                </option>
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c} className="bg-navy-950">
                    {TASK_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {showTaskCategoryFields && (
            <div>
              <label className={labelCls} htmlFor="departamento">
                Departamento
              </label>
              <select
                id="departamento"
                className={inputCls}
                {...register("departamento")}
              >
                <option value="" className="bg-navy-950">
                  Sem departamento
                </option>
                {DEPARTAMENTOS.map((d) => (
                  <option key={d} value={d} className="bg-navy-950">
                    {DEPARTAMENTO_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!isEdit && projectPlanId && projectPlanStageId && !retestOf && (
            <label className="flex items-center gap-2 text-sm text-navy-100/80 sm:col-span-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-500"
                checked={requiredForStage}
                onChange={(e) => setRequiredForStage(e.target.checked)}
              />
              Obrigatória para concluir a etapa
            </label>
          )}
          {showCriticalToggle && (
            <label className="flex items-center gap-2 text-sm text-navy-100/80 sm:col-span-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-500"
                checked={isCritical}
                disabled={isConcluded}
                onChange={(e) => setIsCritical(e.target.checked)}
              />
              Caminho crítico
            </label>
          )}
          {/* MyFamily: campo "Projeto" retirado da experiência (simplificação
           *  do formulário) — a vinculação com ProjectPlan continua existindo
           *  por baixo (projectPlanId/ProjectPlan.name), só não aparece como
           *  input aqui. Outros Spaces mantêm o campo — MAS só pra Task SEM
           *  vínculo real de projeto: com `effectiveProjectPlanId`, o nome já
           *  aparece (só leitura, autoritativo) no bloco de contexto acima
           *  (§4); duplicar aqui como texto livre editável deixaria dois
           *  "Projeto" na tela e prometeria uma edição que não existe — o
           *  campo digitado seria sempre ignorado (o backend deriva de
           *  ProjectPlan.name). Continua existindo pro agrupamento leve
           *  usado noutros domínios (ex.: `showProjects` do espaço solar),
           *  que não tem ProjectPlan nenhum por trás. */}
          {space !== "myfamily" && !effectiveProjectPlanId && (
            <div>
              <label className={labelCls} htmlFor="projectName">
                Projeto
              </label>
              <input
                id="projectName"
                className={inputCls}
                placeholder="Ex.: Site institucional"
                {...register("projectName")}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="type">
              Tipo de atividade
            </label>
            <select id="type" className={inputCls} {...register("type")}>
              {TASK_TYPES.map((t) => (
                <option key={t} value={t} className="bg-navy-950">
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="recurrence">
              Recorrência
            </label>
            <select
              id="recurrence"
              className={inputCls}
              {...register("recurrence")}
            >
              <option value="" className="bg-navy-950">
                Não repetir
              </option>
              {TASK_RECURRENCES.map((r) => (
                <option key={r} value={r} className="bg-navy-950">
                  {TASK_RECURRENCE_LABELS[r]}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-navy-100/40">
              Ao concluir, a próxima ocorrência é criada automaticamente.
            </p>
          </div>
        </div>

        {watchedRecurrence && (
          <div className="rounded-xl border border-white/8 bg-navy-950/30 p-3">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="recurrenceTime">
                  Horário
                </label>
                <input
                  id="recurrenceTime"
                  type="time"
                  className={inputCls}
                  {...register("recurrenceTime")}
                />
              </div>
              <div>
                <p className={labelCls}>Dia/horário aplicável</p>
                <p className="mt-1.5 text-sm text-white">
                  {recurrencePreview?.applicable ??
                    "Defina o prazo para calcular."}
                </p>
              </div>
            </div>
            <div className="mt-3 border-t border-white/8 pt-3">
              <p className={labelCls}>Próxima ocorrência</p>
              <p className="mt-1.5 text-sm font-medium text-emerald-300">
                {recurrencePreview?.next ??
                  "Defina o prazo e o horário para calcular."}
              </p>
            </div>
          </div>
        )}

        {requireWorkContext && (
          <div>
            <label className={labelCls} htmlFor="workContext">
              Contexto da tarefa
              {!isEdit && <span className="text-red-400"> *</span>}
            </label>
            <select
              id="workContext"
              className={inputCls}
              disabled={workContextLocked}
              {...register("workContext")}
            >
              <option value="" className="bg-navy-950">
                Selecione…
              </option>
              {TASK_WORK_CONTEXTS.map((wc) => (
                <option key={wc} value={wc} className="bg-navy-950">
                  {TASK_WORK_CONTEXT_LABELS[wc]}
                </option>
              ))}
            </select>
            {workContextLocked ? (
              <p className="mt-1 text-xs text-white/50">
                Contexto definido pela origem da tarefa.
              </p>
            ) : (
              errors.workContext && (
                <p className="mt-1 text-xs text-red-400">
                  {errors.workContext.message}
                </p>
              )
            )}
          </div>
        )}

        <div
          className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${showClients && showAssignee ? "lg:grid-cols-3" : ""}`}
        >
          {showClients && (
            <div>
              <label className={labelCls} htmlFor="clientId">
                Cliente
              </label>
              {/* Controlado (Controller), como o Responsável abaixo: a lista de
                clientes chega por fetch depois de o formulário montar. Num
                <select> não-controlado o cliente salvo era aplicado antes de a
                <option> existir e o campo reabria em "Sem cliente". */}
              <Controller
                control={control}
                name="clientId"
                render={({ field }) => (
                  <select id="clientId" className={inputCls} {...field}>
                    <option value="" className="bg-navy-950">
                      Sem cliente
                    </option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id} className="bg-navy-950">
                        {c.companyName}
                      </option>
                    ))}
                  </select>
                )}
              />
              {errors.clientId && (
                <p className="mt-1 text-xs text-red-400">
                  {errors.clientId.message}
                </p>
              )}
            </div>
          )}
          {showAssignee && (
            <div>
              <label className={labelCls} htmlFor="assigneeId">
                Responsável
              </label>
              {/* Controlado (Controller) de propósito: o responsável padrão é
                aplicado via setValue logo após o fetch da equipe, ANTES das
                <option> renderizarem. Num <select> não-controlado o valor não
                "cola" (volta pra "Sem responsável") — por isso quem criava a
                tarefa não vinha pré-selecionado e ela salvava sem responsável.
                Como controlado, o valor é reaplicado a cada render. */}
              <Controller
                control={control}
                name="assigneeId"
                render={({ field }) => (
                  <select id="assigneeId" className={inputCls} {...field}>
                    <option value="" className="bg-navy-950">
                      Sem responsável
                    </option>
                    {team.map((m) => (
                      <option key={m.id} value={m.id} className="bg-navy-950">
                        {m.name}
                      </option>
                    ))}
                  </select>
                )}
              />
            </div>
          )}
          <div>
            <label className={labelCls} htmlFor="priority">
              Prioridade
            </label>
            <select
              id="priority"
              className={inputCls}
              {...register("priority")}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p} className="bg-navy-950">
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Gerada pela ativação automática (§17-19) — função/dependência/SLA/
          aprovação vêm do modelo de execução do serviço; só leitura aqui,
          gerenciados em Configurações → Modelo de execução por serviço. */}
        {isEdit &&
          (initial?.teamRoleName ||
            initial?.dependsOnTitle ||
            initial?.slaHours != null ||
            (initial?.approvalType && initial.approvalType !== "NONE")) && (
            <div className="space-y-1.5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3 text-xs text-cyan-200">
              {initial?.teamRoleName && (
                <p className="flex items-center gap-1.5">
                  <UserRound className="h-3.5 w-3.5" />
                  Função responsável: <strong>{initial.teamRoleName}</strong>
                  {initial.teamRoleCurrentUserName &&
                    ` (${initial.teamRoleCurrentUserName})`}
                </p>
              )}
              {initial?.dependsOnTitle && (
                <p className="flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" />
                  Depende de: <strong>{initial.dependsOnTitle}</strong>
                  {initial.blockedByDependency
                    ? " — ainda não concluída"
                    : " — concluída"}
                </p>
              )}
              {initial?.slaHours != null && (
                <p className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  SLA: {initial.slaHours}h
                </p>
              )}
              {initial?.approvalType && initial.approvalType !== "NONE" && (
                <p className="flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {APPROVAL_TYPE_LABELS[initial.approvalType]}
                </p>
              )}
            </div>
          )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="status">
              Status
            </label>
            <select id="status" className={inputCls} {...register("status")}>
              {statusOptions.map((col) => (
                <option
                  key={col.status}
                  value={col.status}
                  className="bg-navy-950"
                >
                  {col.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="dueDate">
              Prazo
            </label>
            <input
              id="dueDate"
              type="date"
              className={inputCls}
              name={dueDateRegister.name}
              onChange={dueDateRegister.onChange}
              onBlur={dueDateRegister.onBlur}
              ref={(el) => {
                dueDateRegister.ref(el);
                dueDateInputRef.current = el;
              }}
            />
            {showTaskDateShortcuts && (
              <div className="mt-1.5">
                <DateShortcuts
                  presets={TASK_DATE_PRESETS}
                  onPick={(iso) =>
                    setValue("dueDate", iso, { shouldValidate: true })
                  }
                  customInputRef={dueDateInputRef}
                />
              </div>
            )}
            {errors.dueDate && (
              <p className="mt-1 text-xs text-red-400">
                {errors.dueDate.message}
              </p>
            )}
          </div>
        </div>

        {/* MyFamily: "Próxima ação"/"Quando" e "Resultado/observações"
         *  retirados da experiência (simplificação do formulário) — os
         *  campos continuam existindo no model/backend, só não aparecem
         *  aqui. Outros Spaces mantêm ambos. */}
        {space !== "myfamily" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="nextAction">
                Próxima ação
              </label>
              <input
                id="nextAction"
                className={inputCls}
                placeholder="Ex.: enviar proposta"
                {...register("nextAction")}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="nextActionAt">
                Quando
              </label>
              <input
                id="nextActionAt"
                type="date"
                className={inputCls}
                {...register("nextActionAt")}
              />
            </div>
          </div>
        )}

        {/* Veredito estruturado (Rodada 3, §9) — só QA e BETA. Distinto do
         *  campo de texto livre logo abaixo: aqui é o "aprovado/reprovado"
         *  em si (`stageOutcome`), ali é a evidência em texto
         *  (`outcome`) — os dois convivem, nenhum substitui o outro.
         *  INDEPENDENTE de status: uma Task pode estar concluída (trabalho
         *  de testar terminado) e reprovada (o teste falhou) ao mesmo
         *  tempo — nunca inferir um a partir do outro. */}
        {stageFieldMeta?.stageOutcomeBlockLabel && stageOutcomeOptions && (
          <div>
            <label className={labelCls} htmlFor="stageOutcome">
              {stageFieldMeta.stageOutcomeBlockLabel}
            </label>
            <select
              id="stageOutcome"
              className={inputCls}
              // Rodada 4, §6: veredito de tentativa concluída é histórico
              // (o backend recusa a troca em qualquer Space).
              disabled={Boolean(
                initial &&
                isStageVerdictFrozen({
                  stageCode: effectiveStageCode,
                  isDone: isConcluded,
                  stageOutcome: initial.stageOutcome,
                  required: initial.requiredForStageCompletion,
                }),
              )}
              {...register("stageOutcome")}
            >
              {stageOutcomeOptions.map((value) => (
                <option key={value} value={value} className="bg-navy-950">
                  {TASK_STAGE_OUTCOME_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* MyFamily simplifica o formulário pra tarefa AVULSA (decisão
         *  original — ver comentário acima, em "Próxima ação"/"Quando"), mas
         *  Task de PROJETO precisa deste campo: é onde QA registra resultado
         *  de teste, Beta registra feedback do cliente, Garantia registra a
         *  solução — o próprio propósito da Rodada 2. Sem esta exceção, os
         *  helpers de `stageFieldMeta` acima nunca apareceriam pra ninguém:
         *  hoje 100% dos ProjectPlan reais são do MyFamily. */}
        {(space !== "myfamily" || effectiveProjectPlanId) && (
          <div>
            <label className={labelCls} htmlFor="outcome">
              {stageFieldMeta?.outcomeLabel ??
                "Resultado / observações da atividade"}
            </label>
            <AutoResizeTextarea
              id="outcome"
              className={inputCls}
              placeholder={
                stageFieldMeta?.outcomeHelper ??
                "Ex.: cliente pediu retorno na próxima semana..."
              }
              {...register("outcome")}
            />
          </div>
        )}

        {/* Tempo estimado + Cronômetro */}
        <div className="rounded-xl border border-white/8 bg-navy-950/30 p-3">
          <div className="mb-3 flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 text-navy-100/40" />
            <span className="text-xs font-medium text-navy-100/60">
              Controle de tempo
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Tempo estimado */}
            <div>
              <label className={labelCls}>Tempo estimado</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type="number"
                    min="0"
                    max="999"
                    placeholder="0"
                    className={smallInputCls}
                    {...register("estimatedH")}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-navy-100/30">
                    h
                  </span>
                </div>
                <span className="text-navy-100/30">:</span>
                <div className="relative flex-1">
                  <input
                    type="number"
                    min="0"
                    max="59"
                    placeholder="00"
                    className={smallInputCls}
                    {...register("estimatedM")}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-navy-100/30">
                    min
                  </span>
                </div>
              </div>
              {/* Referência da triagem: vale para o chamado todo, não é
                  copiada para a tarefa (um chamado pode ter várias). */}
              {initial?.ticketId && originTicket && (
                <p className="mt-1.5 text-[11px] text-navy-100/50">
                  {originTicket.estimatedMinutes != null ? (
                    <>
                      Estimativa da triagem do chamado:{" "}
                      <span className="font-medium text-amber-200">
                        {fmtMinutes(originTicket.estimatedMinutes)}
                      </span>
                    </>
                  ) : (
                    "O chamado ainda não tem estimativa da triagem."
                  )}
                </p>
              )}
            </div>

            {/* Cronômetro */}
            <div>
              <label className={labelCls}>Tempo executado</label>
              {isEdit ? (
                <div className="flex items-center gap-2">
                  <div
                    className={`flex flex-1 items-center justify-center rounded-lg border px-3 py-2 font-mono text-sm tabular-nums transition-colors ${
                      running
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border-white/10 bg-navy-950/60 text-white"
                    }`}
                  >
                    {running && initial?.id ? (
                      <TimerClock taskId={initial.id} />
                    ) : (
                      fmtClock(stoppedSeconds)
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={
                      running
                        ? () => void timer.stop(initial!.id)
                        : () =>
                            timer.start(
                              initial!.id,
                              initial!.trackedSeconds,
                              executor,
                              initial!.title,
                            )
                    }
                    className={`shrink-0 rounded-lg border px-3 py-2 transition-colors ${
                      running
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                        : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                    }`}
                    title={running ? "Parar cronômetro" : "Iniciar cronômetro"}
                  >
                    {running ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </button>
                </div>
              ) : (
                <p className="rounded-lg border border-white/5 bg-navy-950/40 px-3 py-2 text-xs text-navy-100/30">
                  Disponível após salvar a tarefa
                </p>
              )}
              {isEdit && space && (
                <button
                  type="button"
                  onClick={() => setShowLancarHoras(true)}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300 hover:text-cyan-200"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Lançar horas manualmente
                </button>
              )}
            </div>
          </div>

          {/* Executor — quem está executando esta atividade (permite vários
            cronômetros simultâneos: você, IA, sistema ou monitoramento). */}
          {isEdit && (
            <div className="mt-3">
              <label className={labelCls}>Quem está executando</label>
              {running && runningExecutor ? (
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${EXECUTOR_META[runningExecutor].chip}`}
                  >
                    {(() => {
                      const Icon = EXECUTOR_META[runningExecutor].icon;
                      return <Icon className="h-3.5 w-3.5" />;
                    })()}
                    {EXECUTOR_META[runningExecutor].label}
                  </span>
                  <span className="text-[11px] text-navy-100/40">
                    em andamento — pare para trocar
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {EXECUTORS.map((ex) => {
                    const m = EXECUTOR_META[ex];
                    const Icon = m.icon;
                    const active = executor === ex;
                    return (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => setExecutor(ex)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? `border-transparent ${m.chip}`
                            : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {EXECUTOR_LABELS[ex]}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Início/conclusão — só leitura, derivadas do Kanban (Fase 8.4). */}
          {isEdit && (initial?.startedAt || initial?.completedAt) && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-navy-100/40">
              {initial?.startedAt && (
                <span>
                  Iniciada em{" "}
                  {new Date(initial.startedAt).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
              {initial?.completedAt && (
                <span>
                  Concluída em{" "}
                  {new Date(initial.completedAt).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Etiquetas */}
        <div>
          <label className={labelCls}>Etiquetas</label>
          <TaskTagPicker selected={tags} onChange={setTags} />
        </div>

        {/* Checklist */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className={labelCls}>
              Checklist{" "}
              {checklist.length > 0 && (
                <span className="text-navy-100/40">
                  ({doneCount}/{checklist.length})
                </span>
              )}
            </label>
            <button
              type="button"
              onClick={() => setShowTemplatePicker(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300 hover:text-cyan-200"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Usar modelo de checklist
            </button>
          </div>
          <div className="space-y-2">
            {checklist.map((item, i) => (
              <div
                key={i}
                className="rounded-lg border border-white/10 bg-navy-950/40 px-2 py-1.5"
              >
                <div className="flex items-center gap-2">
                  <div className="flex shrink-0 flex-col">
                    <button
                      type="button"
                      onClick={() => moveChecklistItem(i, -1)}
                      disabled={i === 0}
                      className="text-navy-100/20 hover:text-white disabled:opacity-20"
                      aria-label="Mover item para cima"
                    >
                      <ChevronUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveChecklistItem(i, 1)}
                      disabled={i === checklist.length - 1}
                      className="text-navy-100/20 hover:text-white disabled:opacity-20"
                      aria-label="Mover item para baixo"
                    >
                      <ChevronDown className="h-3 w-3" />
                    </button>
                  </div>
                  <GripVertical className="h-3.5 w-3.5 shrink-0 text-navy-100/20" />
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => toggleChecklistItem(i)}
                    className="h-4 w-4 accent-orange-500"
                  />
                  <input
                    value={item.text}
                    onChange={(e) =>
                      setChecklist((prev) =>
                        prev.map((it, idx) =>
                          idx === i ? { ...it, text: e.target.value } : it,
                        ),
                      )
                    }
                    className={`flex-1 bg-transparent text-sm focus:outline-none ${item.done ? "text-navy-100/40 line-through" : "text-white"}`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setChecklist((prev) => prev.filter((_, idx) => idx !== i))
                    }
                    className="text-navy-100/30 hover:text-red-400"
                    aria-label="Remover item"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {item.done && item.completedByName && (
                  <p className="ml-[3.75rem] mt-0.5 text-[10px] text-navy-100/30">
                    Concluído por {item.completedByName}
                    {item.completedAt &&
                      ` em ${new Date(item.completedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
                  </p>
                )}
              </div>
            ))}
            <div className="flex gap-2">
              <input
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addChecklistItem();
                  }
                }}
                placeholder="Adicionar item..."
                className={inputCls}
              />
              <button
                type="button"
                onClick={addChecklistItem}
                className="shrink-0 rounded-lg border border-white/10 px-3 text-navy-100/70 hover:bg-white/5 hover:text-white"
                aria-label="Adicionar item"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {showTemplatePicker && (
          <ChecklistTemplatePicker
            hasExistingItems={checklist.length > 0}
            accent={accent}
            // Contexto de variáveis dinâmicas (§7) — só o que o formulário já
            // tem em mãos agora mesmo (título/prazo digitados até aqui,
            // usuário logado, plano de projeto e espaço ativos). Nenhum fetch
            // novo: `getSpace` é lookup em config estática, não I/O.
            context={{
              user: { name: currentUserName },
              task: {
                title: getValues("title"),
                description: getValues("description"),
                priority: getValues("priority"),
                dueDate: getValues("dueDate"),
                estimatedMinutes:
                  Number(getValues("estimatedH")) * 60 +
                    Number(getValues("estimatedM")) || undefined,
              },
              project: { name: projectPlanName },
              space: { name: space ? getSpace(space).name : undefined },
            }}
            onApply={applyChecklistTemplate}
            onClose={() => setShowTemplatePicker(false)}
          />
        )}

        {showLancarHoras && isEdit && space && (
          <LancarHorasModal
            taskId={initial!.id}
            taskTitle={initial!.title}
            currentUserId={currentUserId ?? ""}
            currentUserName={currentUserName ?? ""}
            isAdmin={isAdmin}
            onClose={() => setShowLancarHoras(false)}
            onSaved={(result) => {
              setShowLancarHoras(false);
              setTrackedSecondsOverride(result.trackedSeconds);
            }}
          />
        )}

        {showKickoffMeeting && space && kickoffTemplates && (
          <StartMeetingModal
            space={getSpace(space)}
            templates={kickoffTemplates}
            onCancel={() => setShowKickoffMeeting(false)}
            onStarted={handleKickoffMeetingStarted}
            initialTemplateRef="cliente"
            initialTitle={
              initial?.clientName
                ? `Kickoff — ${initial.clientName}`
                : "Kickoff"
            }
            initialClientId={initial?.clientId ?? undefined}
            initialClientLabel={initial?.clientName ?? undefined}
            initialDealId={initial?.dealId ?? undefined}
            initialDealLabel={initial?.dealTitle ?? undefined}
          />
        )}
      </fieldset>

      {serverError && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {serverError}
        </p>
      )}

      {kickoffWarning && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          {kickoffWarning}
        </p>
      )}

      {isConcluded && initial?.completionReport?.trim() ? (
        <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300/80">
            Parecer da execução
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm text-navy-100/90">
            {initial.completionReport}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-navy-100/50">
            {initial.completedAt ? (
              <span>
                Concluída em{" "}
                {new Date(initial.completedAt).toLocaleString("pt-BR", {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
            ) : null}
            {initial.assigneeName ? (
              <span>Responsável: {initial.assigneeName}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          {isLocked ? "Fechar" : "Cancelar"}
        </button>
        {showKickoffButton && (
          <button
            type="button"
            onClick={handleOpenKickoffMeeting}
            disabled={kickoffLocked}
            className="rounded-lg border border-sky-400/40 px-4 py-2 text-sm font-semibold text-sky-300 transition-colors hover:bg-sky-400/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Iniciar Kickoff
          </button>
        )}
        {/* Salvar nunca muda o status. Concluir = salvar + concluir: leva
         *  todos os campos do formulário no mesmo PATCH da conclusão. */}
        {!isLocked && isEdit && Boolean(doneStatuses?.length) && (
          <button
            type="button"
            onClick={handleConclude}
            disabled={concluding || isSubmitting}
            className="rounded-lg border border-emerald-400/40 px-4 py-2 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {concluding ? "Concluindo..." : "Concluir tarefa"}
          </button>
        )}
        {!isLocked && (
          <button
            type="submit"
            disabled={isSubmitting || concluding}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
          >
            {isSubmitting && !concluding
              ? "Salvando..."
              : isEdit
                ? "Salvar alterações"
                : "Criar tarefa"}
          </button>
        )}
      </div>

      {showCompletionReportModal && (
        <Modal
          title="Concluir tarefa"
          onClose={() => {
            if (concluding) return;
            setShowCompletionReportModal(false);
          }}
          footer={
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={concluding}
                onClick={() => setShowCompletionReportModal(false)}
                className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={concluding}
                onClick={handleConfirmCompletionReport}
                className="rounded-lg border border-emerald-400/40 px-4 py-2 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {concluding ? "Concluindo..." : "Concluir e registrar parecer"}
              </button>
            </div>
          }
        >
          <label className="block text-sm font-medium text-navy-100/80">
            Parecer da execução
          </label>
          <AutoResizeTextarea
            value={completionReportDraft}
            onChange={(e) => setCompletionReportDraft(e.target.value)}
            maxLength={COMPLETION_REPORT_MAX}
            minRows={4}
            className="mt-2 w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-navy-100/40"
            placeholder="Descreva de forma objetiva o que foi realizado…"
            disabled={concluding}
          />
          <p className="mt-2 text-xs text-navy-100/50">
            Descreva o que foi realizado. O solicitante recebe o parecer por
            e-mail quando o chamado for resolvido (todas as tarefas vinculadas
            concluídas) — não a cada tarefa.
          </p>
          {completionReportError ? (
            <p className="mt-2 text-sm text-red-300">{completionReportError}</p>
          ) : null}
        </Modal>
      )}
    </form>
  );
}
