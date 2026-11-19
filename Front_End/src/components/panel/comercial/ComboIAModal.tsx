"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles, Check } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface Suggestion {
  name: string;
  audience: string;
  level: string;
  description: string;
  serviceIds: string[];
}

interface Props {
  serviceRefs: { id: string; name: string }[];
  onClose: () => void;
  onCreated: () => void;
}

/** Modal de sugestão de combos por IA (Fase 6). */
export function ComboIAModal({ serviceRefs, onClose, onCreated }: Props) {
  const [segment, setSegment] = useState("");
  const [audience, setAudience] = useState("");
  const [level, setLevel] = useState<
    "" | "entrada" | "intermediario" | "completo"
  >("");
  const [count, setCount] = useState("3");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [creatingIdx, setCreatingIdx] = useState<number | null>(null);
  const [createdIdx, setCreatedIdx] = useState<Set<number>>(new Set());

  // Feature-045.11: a chamada em andamento pode ser cancelada (botão ou
  // fechar o modal) — o servidor também interrompe a IA.
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  const cancel = () => controllerRef.current?.abort();

  const nameOf = (id: string) =>
    serviceRefs.find((s) => s.id === id)?.name ?? id;

  const generate = async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    setSuggestions(null);
    try {
      const res = await fetch("/api/painel/precifica/combos-ia", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          segment,
          audience: audience || undefined,
          level: level || undefined,
          count: Number(count) || 3,
        }),
      });
      const json = await res.json();
      if (res.status === 503) {
        setError(
          "IA indisponível. Configure ANTHROPIC_API_KEY nas variáveis de ambiente.",
        );
        return;
      }
      if (!res.ok) throw new Error(json.error || "Erro ao gerar combos");
      setSuggestions(json.suggestions ?? []);
    } catch (e) {
      if (controller.signal.aborted) return; // cancelado: sem mensagem de erro
      setError(e instanceof Error ? e.message : "Erro ao gerar combos");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setLoading(false);
    }
  };

  const createCombo = async (idx: number, s: Suggestion) => {
    setCreatingIdx(idx);
    try {
      const res = await fetch("/api/painel/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: s.name,
          audience: s.audience,
          level: s.level,
          description: s.description,
          items: s.serviceIds.map((serviceId) => ({ serviceId, quantity: 1 })),
        }),
      });
      if (!res.ok) throw new Error("Erro ao criar combo");
      setCreatedIdx((prev) => new Set(prev).add(idx));
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao criar combo");
    } finally {
      setCreatingIdx(null);
    }
  };

  return (
    <Modal title="Sugerir combos com IA" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-navy-100/50">
          A IA propõe combos coerentes usando os serviços que você já cadastrou.
          Revise e clique em &quot;Criar&quot; para persistir cada um.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Segmento *</label>
            <input
              className={inputCls}
              placeholder="Ex.: advocacia, beleza"
              value={segment}
              onChange={(e) => setSegment(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Público (opcional)</label>
            <input
              className={inputCls}
              placeholder="Ex.: escritório de médio porte"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>Nível</label>
            <select
              className={inputCls}
              value={level}
              onChange={(e) => setLevel(e.target.value as typeof level)}
            >
              <option value="" className="bg-navy-950">
                — variar
              </option>
              <option value="entrada" className="bg-navy-950">
                Entrada
              </option>
              <option value="intermediario" className="bg-navy-950">
                Intermediário
              </option>
              <option value="completo" className="bg-navy-950">
                Completo
              </option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Qtd sugestões</label>
            <input
              type="number"
              min="1"
              max="6"
              className={inputCls}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </div>
        </div>

        {error && (
          <p className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={generate}
          disabled={loading || !segment.trim()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2.5 text-sm font-semibold text-white shadow-lg disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {loading ? "Gerando…" : "Gerar sugestões"}
        </button>
        {loading ? (
          <button
            type="button"
            onClick={cancel}
            className="w-full rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Cancelar
          </button>
        ) : null}

        {suggestions && suggestions.length === 0 && (
          <p className="text-sm text-navy-100/40">
            A IA não conseguiu montar combos com os serviços atuais. Cadastre
            mais serviços e tente de novo.
          </p>
        )}

        {suggestions && suggestions.length > 0 && (
          <div className="space-y-3">
            {suggestions.map((s, i) => (
              <div
                key={i}
                className="rounded-xl border border-white/10 bg-navy-950/40 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {s.name}{" "}
                      <span className="ml-1 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-normal text-navy-100/60">
                        {s.level}
                      </span>
                    </h3>
                    <p className="text-[11px] text-navy-100/50">{s.audience}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => createCombo(i, s)}
                    disabled={creatingIdx === i || createdIdx.has(i)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold shadow disabled:opacity-60 ${
                      createdIdx.has(i)
                        ? "bg-emerald-500 text-white"
                        : "bg-gradient-to-r from-orange-500 to-orange-400 text-white"
                    }`}
                  >
                    {creatingIdx === i ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : createdIdx.has(i) ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : null}
                    {createdIdx.has(i) ? "Criado" : "Criar"}
                  </button>
                </div>
                <p className="mt-2 text-xs text-navy-100/70">{s.description}</p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {s.serviceIds.map((id) => (
                    <li
                      key={id}
                      className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-navy-100/70"
                    >
                      {nameOf(id)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
