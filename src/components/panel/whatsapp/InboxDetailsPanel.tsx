"use client";

import { useEffect, useState } from "react";
import {
  Clock3,
  Copy,
  Globe,
  History,
  Loader2,
  Pencil,
  Save,
  StickyNote,
  Tag,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import {
  addInboxNote,
  deleteInboxNote,
  fetchDepartments,
  fetchInboxDetails,
  saveInboxSettings,
  updateInboxNote,
} from "@/lib/whatsapp/client";
import {
  chatDisplayName,
  departmentLabel,
  isGroupJid,
  isLidJid,
  jidToDisplayPhone,
} from "@/lib/whatsapp/ui";
import { RenameContactModal } from "./RenameContactModal";
import type {
  WaBusinessDay,
  WaInboxDetails,
  WaInboxSettings,
  WaInboxStatus,
} from "@/lib/whatsapp/types";
import { useWhatsApp } from "./WhatsAppProvider";
import { ContactAvatar } from "./ContactAvatar";

const INBOX_STATUSES: WaInboxStatus[] = [
  "novo",
  "aguardando",
  "em_atendimento",
  "pendente",
  "encerrado",
];

const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Fusos horários brasileiros — cobre todos os horários oficiais do país. */
const BRAZIL_TIMEZONES = [
  { value: "America/Noronha", label: "Fernando de Noronha (UTC-2)" },
  { value: "America/Sao_Paulo", label: "Brasília (UTC-3)" },
  { value: "America/Manaus", label: "Manaus (UTC-4)" },
  { value: "America/Rio_Branco", label: "Rio Branco (UTC-5)" },
];

/**
 * Coluna de detalhes do contato/atendimento: status, fila, responsável, tags,
 * notas internas e (admin) horário comercial/ausência. Busca seus próprios
 * dados — pode ser montado tanto como coluna fixa (xl+) quanto num drawer
 * (`onClose` presente) sem depender do estado do <Conversation/>.
 */
export function InboxDetailsPanel({
  account,
  jid,
  onClose,
}: {
  account: SpaceId;
  jid: string;
  onClose?: () => void;
}) {
  const { chatsOf, updateInbox } = useWhatsApp();
  const chat = chatsOf(account).find((c) => c.id === jid);
  const name = chatDisplayName(jid, chat?.name);
  const group = chat?.isGroup || isGroupJid(jid);
  const [renaming, setRenaming] = useState(false);

  const [details, setDetails] = useState<WaInboxDetails | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setDetails(null);
    fetchInboxDetails(account, jid)
      .then((data) => {
        if (active) setDetails(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account, jid]);

  return (
    <div className="flex h-full flex-col bg-navy-950/20">
      <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
        <ContactAvatar
          account={account}
          jid={jid}
          name={name}
          isGroup={group}
          size={36}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">{name}</p>
          <p className="truncate text-[11px] text-navy-100/40">
            {group
              ? "Grupo"
              : jidToDisplayPhone(jid) ||
                (isLidJid(jid) ? "Número oculto pelo WhatsApp" : "")}
          </p>
        </div>
        {chat && (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            aria-label="Renomear contato"
            title="Renomear contato"
            className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Pencil className="h-4 w-4" />
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="rounded-lg p-1.5 text-navy-100/50 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {loading || !details ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-navy-100/30" />
        </div>
      ) : (
        <InboxFields
          account={account}
          jid={jid}
          details={details}
          onDetailsChange={setDetails}
          updateInbox={updateInbox}
        />
      )}

      {renaming && chat && (
        <RenameContactModal
          account={account}
          chat={chat}
          onClose={() => setRenaming(false)}
        />
      )}
    </div>
  );
}

function InboxFields({
  account,
  jid,
  details,
  onDetailsChange,
  updateInbox,
}: {
  account: SpaceId;
  jid: string;
  details: WaInboxDetails;
  onDetailsChange: (
    update: (prev: WaInboxDetails | null) => WaInboxDetails | null,
  ) => void;
  updateInbox: ReturnType<typeof useWhatsApp>["updateInbox"];
}) {
  const { isAdmin, currentUserId } = useWhatsApp();
  const { conversation, settings, agents } = details;
  const [departments, setDepartments] = useState<
    { slug: string; name: string }[]
  >([]);
  const [tagText, setTagText] = useState(conversation.tagNames.join(", "));
  const [noteText, setNoteText] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState("");
  const [awayMessage, setAwayMessage] = useState(settings.awayMessage);
  const [businessDays, setBusinessDays] = useState<WaBusinessDay[]>(
    settings.businessHours,
  );
  const [timezone, setTimezone] = useState(settings.timezone);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetchDepartments(account).then((list) => {
      if (active) setDepartments(list);
    });
    return () => {
      active = false;
    };
  }, [account]);

  useEffect(() => {
    setTagText(conversation.tagNames.join(", "));
  }, [conversation.tagNames]);

  useEffect(() => {
    setAwayMessage(settings.awayMessage);
    setBusinessDays(settings.businessHours);
    setTimezone(settings.timezone);
  }, [settings]);

  const save = async (
    patch: Parameters<typeof updateInbox>[2],
  ): Promise<void> => {
    setSaving(true);
    try {
      const next = await updateInbox(account, jid, patch);
      onDetailsChange((prev) =>
        prev ? { ...prev, conversation: next } : prev,
      );
    } finally {
      setSaving(false);
    }
  };

  const saveTags = () =>
    save({
      tagNames: tagText
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    });

  const submitNote = async () => {
    const text = noteText.trim();
    if (!text) return;
    setSaving(true);
    try {
      const note = await addInboxNote(account, jid, text);
      onDetailsChange((prev) =>
        prev ? { ...prev, notes: [note, ...prev.notes] } : prev,
      );
      setNoteText("");
    } finally {
      setSaving(false);
    }
  };

  const canModify = (note: { authorId?: string }) =>
    note.authorId === currentUserId || isAdmin;

  const startEditNote = (noteId: string, text: string) => {
    setEditingNoteId(noteId);
    setEditingNoteText(text);
  };

  const cancelEditNote = () => {
    setEditingNoteId(null);
    setEditingNoteText("");
  };

  const submitEditNote = async () => {
    const text = editingNoteText.trim();
    if (!text || !editingNoteId) return;
    setSaving(true);
    try {
      const note = await updateInboxNote(account, jid, editingNoteId, text);
      onDetailsChange((prev) =>
        prev
          ? {
              ...prev,
              notes: prev.notes.map((n) => (n.id === note.id ? note : n)),
            }
          : prev,
      );
      cancelEditNote();
    } finally {
      setSaving(false);
    }
  };

  const removeNote = async (noteId: string) => {
    if (!window.confirm("Apagar esta nota interna? Não dá pra desfazer.")) {
      return;
    }
    setSaving(true);
    try {
      await deleteInboxNote(account, jid, noteId);
      onDetailsChange((prev) =>
        prev
          ? { ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }
          : prev,
      );
    } finally {
      setSaving(false);
    }
  };

  const saveSettings = async (patch: Partial<WaInboxSettings>) => {
    setSaving(true);
    try {
      const next = await saveInboxSettings(account, patch);
      onDetailsChange((prev) => (prev ? { ...prev, settings: next } : prev));
    } finally {
      setSaving(false);
    }
  };

  const updateBusinessDay = (
    weekday: number,
    patch: Partial<WaBusinessDay>,
  ) => {
    setBusinessDays((prev) =>
      prev.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    );
  };

  const copyDayToOthers = (weekday: number) => {
    const source = businessDays.find((day) => day.weekday === weekday);
    if (!source) return;
    setBusinessDays((prev) =>
      prev.map((day) =>
        day.weekday === weekday
          ? day
          : {
              ...day,
              enabled: source.enabled,
              start: source.start,
              end: source.end,
            },
      ),
    );
  };

  const saveBusinessHours = () =>
    saveSettings({ awayMessage, businessHours: businessDays, timezone });

  // Fallback pro espaço ainda sem WaDepartment configurado (backfill vazio) —
  // usa os valores vestigiais de settings.departments até alguém salvar a
  // primeira vez em Configurações → WhatsApp → Departamentos.
  const departmentOptions =
    departments.length > 0
      ? departments.map((d) => ({ slug: d.slug, name: d.name }))
      : settings.departments.map((slug) => ({
          slug,
          name: departmentLabel(slug),
        }));
  // A conversa pode estar num departamento arquivado/removido da lista —
  // mantém a opção visível em vez de esconder o valor atual do select.
  const departmentOptionsWithCurrent = departmentOptions.some(
    (d) => d.slug === conversation.department,
  )
    ? departmentOptions
    : [
        {
          slug: conversation.department,
          name: departmentLabel(conversation.department),
        },
        ...departmentOptions,
      ];

  return (
    <div className="flex-1 space-y-5 overflow-y-auto p-4">
      <div className="space-y-3">
        <Field label="Status">
          <span
            className={cn(
              "mb-1 inline-block w-fit rounded-full px-2 py-0.5 text-[10px] font-medium",
              statusClass(conversation.status),
            )}
          >
            {statusLabel(conversation.status)}
          </span>
          <select
            value={conversation.status}
            onChange={(e) =>
              void save({ status: e.target.value as WaInboxStatus })
            }
            disabled={saving}
            className="w-full rounded-lg border border-white/10 bg-navy-900 px-2.5 py-2 text-sm text-white outline-none"
          >
            {INBOX_STATUSES.map((status) => (
              <option key={status} value={status}>
                {statusLabel(status)}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Fila">
          <select
            value={conversation.department}
            onChange={(e) => void save({ department: e.target.value })}
            disabled={saving}
            className="w-full rounded-lg border border-white/10 bg-navy-900 px-2.5 py-2 text-sm text-white outline-none"
          >
            {departmentOptionsWithCurrent.map((department) => (
              <option key={department.slug} value={department.slug}>
                {department.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Responsável">
          <select
            value={conversation.assigneeId ?? ""}
            onChange={(e) => void save({ assigneeId: e.target.value || null })}
            disabled={saving}
            className="w-full rounded-lg border border-white/10 bg-navy-900 px-2.5 py-2 text-sm text-white outline-none"
          >
            <option value="">Sem responsável</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Tags">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 shrink-0 text-navy-100/35" />
            <input
              value={tagText}
              onChange={(e) => setTagText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveTags();
              }}
              placeholder="tags separadas por vírgula"
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-navy-900 px-2.5 py-2 text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void saveTags()}
              disabled={saving}
              title="Salvar tags"
              aria-label="Salvar tags"
              className="shrink-0 rounded-lg bg-white/10 p-2 text-navy-100/70 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
            </button>
          </div>
        </Field>
      </div>

      <div className="border-t border-white/10 pt-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
          <Clock3 className="h-3.5 w-3.5" />
          SLA
        </div>
        <div className="space-y-2 text-[11px]">
          <SlaLine
            label="Primeira resposta"
            dueAt={conversation.firstResponseDueAt}
            completedAt={conversation.firstResponseAt}
          />
          <SlaLine
            label="Resolução"
            dueAt={conversation.resolutionDueAt}
            completedAt={conversation.closedAt}
          />
          {conversation.reopenedCount > 0 && (
            <p className="text-amber-200/75">
              Reaberta {conversation.reopenedCount} vez(es)
            </p>
          )}
        </div>
      </div>

      <div className="border-t border-white/10 pt-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
          <StickyNote className="h-3.5 w-3.5" />
          Notas internas
        </div>
        {conversation.assigneeName && (
          <p className="mb-2 inline-flex items-center gap-1 text-[11px] text-sky-100/70">
            <UserRound className="h-3 w-3" />
            {conversation.assigneeName}
          </p>
        )}
        <div className="flex gap-2">
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            rows={2}
            placeholder="nota interna; o cliente não vê"
            className="min-w-0 flex-1 resize-none rounded-lg border border-white/10 bg-navy-900 px-2.5 py-2 text-sm text-white placeholder:text-navy-100/30 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void submitNote()}
            disabled={saving || !noteText.trim()}
            className="shrink-0 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
          >
            Add
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {details.notes.length === 0 ? (
            <p className="text-[11px] text-navy-100/30">Nenhuma nota ainda.</p>
          ) : (
            details.notes.map((note) => (
              <div
                key={note.id}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2"
              >
                <div className="flex items-center gap-2 text-[10px] text-navy-100/40">
                  <span>{note.authorName ?? "Atendente"}</span>
                  <span>{formatNoteDate(note.createdAt)}</span>
                  {note.editedAt && <span>· editado</span>}
                  {canModify(note) && editingNoteId !== note.id && (
                    <div className="ml-auto flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEditNote(note.id, note.text)}
                        aria-label="Editar nota"
                        title="Editar nota"
                        className="rounded p-0.5 text-navy-100/40 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeNote(note.id)}
                        aria-label="Apagar nota"
                        title="Apagar nota"
                        className="rounded p-0.5 text-navy-100/40 transition-colors hover:bg-red-500/20 hover:text-red-200"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
                {editingNoteId === note.id ? (
                  <div className="mt-1.5 space-y-1.5">
                    <textarea
                      value={editingNoteText}
                      onChange={(e) => setEditingNoteText(e.target.value)}
                      rows={2}
                      autoFocus
                      className="w-full resize-none rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white outline-none"
                    />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void submitEditNote()}
                        disabled={saving || !editingNoteText.trim()}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        onClick={cancelEditNote}
                        className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-navy-100/70 transition-colors hover:bg-white/15"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-navy-100/75">
                    {note.text}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t border-white/10 pt-4">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-navy-100/40">
          <History className="h-3.5 w-3.5" />
          Histórico do atendimento
        </div>
        <div className="space-y-2">
          {details.events.length === 0 ? (
            <p className="text-[11px] text-navy-100/30">
              Nenhum evento auditável ainda.
            </p>
          ) : (
            details.events.map((event) => (
              <div
                key={event.id}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2"
              >
                <div className="flex gap-2 text-[10px] text-navy-100/45">
                  <span>{eventLabel(event.type)}</span>
                  <span className="ml-auto">
                    {formatNoteDate(event.createdAt)}
                  </span>
                </div>
                {event.actorName && (
                  <p className="mt-1 text-[11px] text-navy-100/65">
                    {event.actorName}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="border-t border-white/10 pt-4">
        <p className="text-[11px] text-navy-100/35">
          Ausência: {settings.awayEnabled ? "ativa" : "desativada"} ·{" "}
          {businessHoursSummary(settings.businessHours)}
        </p>
        {isAdmin && (
          <details className="mt-2">
            <summary className="cursor-pointer list-none text-xs font-medium text-navy-100/70">
              Configurar horário comercial
            </summary>
            <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-3 grid grid-cols-2 gap-2">
                <label className="text-[10px] text-navy-100/55">
                  1ª resposta (min)
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    defaultValue={settings.firstResponseSlaMinutes}
                    onBlur={(event) =>
                      void saveSettings({
                        firstResponseSlaMinutes: Number(event.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white outline-none"
                  />
                </label>
                <label className="text-[10px] text-navy-100/55">
                  Resolução (min)
                  <input
                    type="number"
                    min={1}
                    max={525600}
                    defaultValue={settings.resolutionSlaMinutes}
                    onBlur={(event) =>
                      void saveSettings({
                        resolutionSlaMinutes: Number(event.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white outline-none"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-navy-100/75">
                <input
                  type="checkbox"
                  checked={settings.awayEnabled}
                  onChange={(e) =>
                    void saveSettings({ awayEnabled: e.target.checked })
                  }
                  disabled={saving}
                  className="h-4 w-4 rounded border-white/20 bg-navy-900"
                />
                Mensagem de ausência fora do horário
              </label>

              <label className="mt-3 flex items-center gap-2 text-[11px] text-navy-100/60">
                <Globe className="h-3.5 w-3.5 shrink-0" />
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white outline-none"
                >
                  {BRAZIL_TIMEZONES.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="mt-3 space-y-1.5">
                {businessDays.map((day) => (
                  <div key={day.weekday} className="flex items-center gap-1.5">
                    <label className="flex w-16 shrink-0 items-center gap-1.5 text-[11px] text-navy-100/70">
                      <input
                        type="checkbox"
                        checked={day.enabled}
                        onChange={(e) =>
                          updateBusinessDay(day.weekday, {
                            enabled: e.target.checked,
                          })
                        }
                        className="h-3.5 w-3.5 rounded border-white/20 bg-navy-900"
                      />
                      {WEEKDAY_LABELS[day.weekday]}
                    </label>
                    <input
                      type="time"
                      value={day.start}
                      disabled={!day.enabled}
                      onChange={(e) =>
                        updateBusinessDay(day.weekday, {
                          start: e.target.value,
                        })
                      }
                      className="w-24 rounded-lg border border-white/10 bg-navy-900 px-1.5 py-1 text-[11px] text-white outline-none disabled:opacity-40"
                    />
                    <input
                      type="time"
                      value={day.end}
                      disabled={!day.enabled}
                      onChange={(e) =>
                        updateBusinessDay(day.weekday, { end: e.target.value })
                      }
                      className="w-24 rounded-lg border border-white/10 bg-navy-900 px-1.5 py-1 text-[11px] text-white outline-none disabled:opacity-40"
                    />
                    <button
                      type="button"
                      onClick={() => copyDayToOthers(day.weekday)}
                      aria-label={`Copiar horário de ${WEEKDAY_LABELS[day.weekday]} pros outros dias`}
                      title="Copiar pros outros dias"
                      className="ml-auto shrink-0 rounded p-1 text-navy-100/35 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>

              <textarea
                value={awayMessage}
                onChange={(e) => setAwayMessage(e.target.value)}
                rows={2}
                className="mt-3 w-full resize-none rounded-lg border border-white/10 bg-navy-900 px-2 py-1.5 text-xs text-white placeholder:text-navy-100/30 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void saveBusinessHours()}
                disabled={saving}
                className="mt-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/15 disabled:opacity-50"
              >
                Salvar horário
              </button>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function SlaLine({
  label,
  dueAt,
  completedAt,
}: {
  label: string;
  dueAt?: string;
  completedAt?: string;
}) {
  if (!dueAt) {
    return (
      <p className="flex justify-between text-navy-100/45">
        <span>{label}</span>
        <span>não iniciado</span>
      </p>
    );
  }
  const due = new Date(dueAt);
  const end = completedAt ? new Date(completedAt) : new Date();
  const breached = end > due;
  return (
    <p className="flex justify-between gap-2">
      <span className="text-navy-100/55">{label}</span>
      <span className={breached ? "text-red-300" : "text-emerald-300"}>
        {completedAt
          ? breached
            ? "fora do SLA"
            : "dentro do SLA"
          : breached
            ? "SLA vencido"
            : `vence ${formatNoteDate(dueAt)}`}
      </span>
    </p>
  );
}

function eventLabel(type: string): string {
  const labels: Record<string, string> = {
    auto_assign: "Atribuição automática",
    transferred: "Transferência",
    conversation_update: "Atualização",
    reopened: "Conversa reaberta",
    note: "Nota interna",
  };
  return labels[type] ?? type.replace(/_/g, " ");
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wider text-navy-100/35">
        {label}
      </span>
      {children}
    </div>
  );
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    novo: "Novo",
    aguardando: "Aguardando",
    em_atendimento: "Em atendimento",
    pendente: "Pendente",
    encerrado: "Encerrado",
  };
  return labels[status] ?? status;
}

function statusClass(status: string): string {
  const classes: Record<string, string> = {
    novo: "bg-emerald-400/15 text-emerald-100",
    aguardando: "bg-sky-400/15 text-sky-100",
    em_atendimento: "bg-violet-400/15 text-violet-100",
    pendente: "bg-amber-400/15 text-amber-100",
    encerrado: "bg-zinc-400/15 text-zinc-100",
  };
  return classes[status] ?? "bg-white/10 text-navy-100/60";
}

function formatNoteDate(value: string): string {
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function businessHoursSummary(
  days: WaInboxDetails["settings"]["businessHours"],
): string {
  const active = days.filter((day) => day.enabled);
  if (active.length === 0) return "sem horário ativo";
  const uniqueRanges = new Set(active.map((day) => `${day.start}-${day.end}`));
  const dayLabel = active.length === 1 ? "1 dia" : `${active.length} dias`;
  if (uniqueRanges.size === 1) {
    return `${dayLabel} · ${active[0]!.start}-${active[0]!.end}`;
  }
  return `${dayLabel} com horários diferentes`;
}
