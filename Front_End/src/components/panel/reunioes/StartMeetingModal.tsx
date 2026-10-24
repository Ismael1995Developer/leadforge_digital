"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import type { MeetingTemplateDTO } from "@backend/lib/reunioes/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

interface ContextOption {
  id: string;
  label: string;
}

/**
 * Combo de busca leve (PR10) — usado só aqui pros dois seletores de
 * contexto (Cliente/Negócio). Não é infraestrutura genérica de
 * autocomplete (não é exportado, não é reaproveitado fora deste arquivo):
 * só evita duplicar a mesma lógica de debounce/dropdown duas vezes.
 * Nunca carrega a lista inteira — `fetchOptions` já chega limitada
 * (20-30 registros) do backend.
 */
function ContextSearchSelect({
  label,
  placeholder,
  value,
  onChange,
  fetchOptions,
}: {
  label: string;
  placeholder: string;
  value: ContextOption | null;
  onChange: (value: ContextOption | null) => void;
  fetchOptions: (q: string) => Promise<ContextOption[]>;
}) {
  const [query, setQuery] = useState(value?.label ?? "");
  const [options, setOptions] = useState<ContextOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  // Sincroniza o texto exibido quando o valor muda de fora (ex.: Deal
  // selecionado pré-preenche o Client correspondente).
  useEffect(() => {
    setQuery(value?.label ?? "");
  }, [value]);

  // Busca debounced (~300ms) — só dispara com o dropdown aberto, nunca a
  // cada render. Sem `query`, busca os mais recentes (limite já vem do
  // backend), nunca a lista inteira.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const results = await fetchOptions(query);
        if (!cancelled) setOptions(results);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, fetchOptions]);

  return (
    <div className="relative">
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
        {label}
      </label>
      <input
        type="text"
        value={query}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          if (value) onChange(null);
        }}
        className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 pr-14 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
      />
      {value && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange(null);
            setQuery("");
          }}
          className="absolute right-2 top-[34px] text-[11px] font-medium text-navy-100/40 hover:text-white"
        >
          limpar
        </button>
      )}
      {open && (
        <div className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-white/10 bg-navy-900 shadow-xl">
          {loading && (
            <p className="px-3 py-2 text-xs text-navy-100/40">Buscando…</p>
          )}
          {!loading && options.length === 0 && (
            <p className="px-3 py-2 text-xs text-navy-100/40">
              Nenhum resultado.
            </p>
          )}
          {!loading &&
            options.map((opt) => (
              <button
                type="button"
                key={opt.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(opt);
                  setQuery(opt.label);
                  setOpen(false);
                }}
                className="block w-full px-3 py-2 text-left text-sm text-white/90 hover:bg-white/10"
              >
                {opt.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/**
 * Passo 1: escolher o template e dar um título → inicia a reunião.
 * Ao iniciar, o cronômetro da reunião começa e pausa os demais (na sala).
 *
 * Contexto opcional (PR10): Cliente/Negócio, mostrados só quando o espaço
 * tem `showClients`/`showCrm`. Buscas leves e limitadas (nunca a lista
 * inteira nem o board completo) — o servidor é sempre a autoridade final
 * sobre a combinação Client/Deal (`resolveMeetingContext`); a pré-seleção
 * do Client ao escolher um Deal aqui é só UX.
 *
 * Valores iniciais (PR11): usados pelo botão "Iniciar Kickoff" (Task de
 * agendamento → `TarefaForm`) pra pré-preencher o modelo/título/contexto a
 * partir dos campos da própria Task — todos opcionais, sem efeito no fluxo
 * normal (abrir o modal do zero). O servidor continua sendo a autoridade
 * final via `resolveMeetingContext`; isto é só preenchimento de UX.
 */
export function StartMeetingModal({
  space,
  templates,
  onCancel,
  onStarted,
  initialTemplateRef,
  initialTitle,
  initialClientId,
  initialClientLabel,
  initialDealId,
  initialDealLabel,
}: {
  space: SpaceConfig;
  templates: MeetingTemplateDTO[];
  onCancel: () => void;
  onStarted: (meetingId: string) => void;
  initialTemplateRef?: string;
  initialTitle?: string;
  initialClientId?: string;
  initialClientLabel?: string;
  initialDealId?: string;
  initialDealLabel?: string;
}) {
  const [templateRef, setTemplateRef] = useState(
    initialTemplateRef ?? templates[0]?.ref ?? "",
  );
  const [title, setTitle] = useState(initialTitle ?? "");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [client, setClient] = useState<ContextOption | null>(
    initialClientId
      ? { id: initialClientId, label: initialClientLabel ?? "" }
      : null,
  );
  const [deal, setDeal] = useState<ContextOption | null>(
    initialDealId ? { id: initialDealId, label: initialDealLabel ?? "" } : null,
  );

  const selected = templates.find((t) => t.ref === templateRef);

  const fetchClientOptions = useCallback(async (q: string) => {
    const params = new URLSearchParams({ options: "1" });
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/painel/clientes?${params.toString()}`);
    if (!res.ok) return [];
    const j = await res.json();
    return (j.clients ?? []).map((c: { id: string; companyName: string }) => ({
      id: c.id,
      label: c.companyName,
    }));
  }, []);

  const fetchDealOptions = useCallback(async (q: string) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/painel/crm/options?${params.toString()}`);
    if (!res.ok) return [];
    const j = await res.json();
    return (j.deals ?? []).map(
      (d: {
        id: string;
        title: string;
        clientId: string | null;
        clientName: string | null;
      }) => ({
        id: d.id,
        label: d.title,
        clientId: d.clientId,
        clientName: d.clientName,
      }),
    );
  }, []);

  // Deal selecionado sincroniza o Cliente imediatamente (hotfix pós-#290):
  // `listDealOptions` já traz `clientName` junto — nunca precisa de um
  // fetch extra pra pré-selecionar (a versão anterior buscava
  // `/api/painel/clientes/:id` depois, criando uma janela de estado
  // obsoleto/corrida). Troca de Deal SEMPRE substitui o Client atual (nunca
  // mantém o anterior); Deal sem Client limpa o Client. Limpar o próprio
  // campo Deal (`value === null`) preserva o Client já escolhido — não é
  // necessário inventar lógica de proveniência aqui. Servidor continua
  // sendo a autoridade final (`resolveMeetingContext`).
  const handleDealChange = (
    value:
      | (ContextOption & {
          clientId?: string | null;
          clientName?: string | null;
        })
      | null,
  ) => {
    setDeal(value);
    if (!value) return;
    setClient(
      value.clientId && value.clientName
        ? { id: value.clientId, label: value.clientName }
        : null,
    );
  };

  const start = async () => {
    if (title.trim().length < 2) {
      setError("Dê um título para a reunião.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/reunioes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateRef,
          title: title.trim(),
          ...(client ? { clientId: client.id } : {}),
          ...(deal ? { dealId: deal.id } : {}),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error ?? "Não foi possível iniciar a reunião.");
        return;
      }
      const j = await res.json();
      onStarted(j.meeting.id);
    } finally {
      setStarting(false);
    }
  };

  const showContext = space.showClients || space.showCrm;

  return (
    <Modal title="Iniciar reunião" onClose={onCancel}>
      <div className="space-y-5">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
            Título
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            placeholder="Ex.: Alinhamento semanal, Kickoff Cliente X…"
            className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
          />
        </div>

        {showContext && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
              Contexto da reunião (opcional)
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {space.showClients && (
                <ContextSearchSelect
                  label="Cliente"
                  placeholder="Buscar cliente…"
                  value={client}
                  onChange={setClient}
                  fetchOptions={fetchClientOptions}
                />
              )}
              {space.showCrm && (
                <ContextSearchSelect
                  label="Negócio"
                  placeholder="Buscar negócio…"
                  value={deal}
                  onChange={handleDealChange}
                  fetchOptions={fetchDealOptions}
                />
              )}
            </div>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-navy-100/50">
            Modelo de reunião
          </label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {templates.map((t) => {
              const active = t.ref === templateRef;
              return (
                <button
                  type="button"
                  key={t.ref}
                  onClick={() => setTemplateRef(t.ref)}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? "border-emerald-400/70 bg-emerald-400/10"
                      : "border-white/10 hover:border-white/20"
                  }`}
                >
                  <p className="text-sm font-semibold text-white">
                    {t.name}
                    {t.builtin && (
                      <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-navy-100/50">
                        pronto
                      </span>
                    )}
                  </p>
                  {t.description && (
                    <p className="mt-0.5 text-xs text-navy-100/50">
                      {t.description}
                    </p>
                  )}
                  <p className="mt-1.5 text-[11px] text-navy-100/40">
                    {t.questions.length} pergunta(s) · {t.defaultItems.length}{" "}
                    item(ns) no checklist
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {selected && selected.defaultItems.length > 0 && (
          <div className="rounded-lg border border-white/5 bg-white/[.02] p-3">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-navy-100/40">
              Checklist inicial
            </p>
            <ul className="space-y-0.5 text-xs text-navy-100/60">
              {selected.defaultItems.map((it, i) => (
                <li key={i}>• {it.text}</li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="text-sm text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={start}
            disabled={starting}
            className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-60`}
          >
            {starting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            Iniciar reunião
          </button>
        </div>
      </div>
    </Modal>
  );
}
