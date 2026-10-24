"use client";

import { NETWORKS } from "@backend/lib/calendario-editorial/types";
import type { EstrategiaAnswers } from "@backend/lib/planejamento-editorial/types";
import { chipButtonCls, inputCls, labelCls } from "../formClasses";

interface Step2Props {
  value: Partial<EstrategiaAnswers>;
  onChange: (value: Partial<EstrategiaAnswers>) => void;
}

const OBJECTIVE_OPTIONS = [
  "Reconhecimento de marca",
  "Engajamento",
  "Geração de leads",
  "Vendas",
  "Relacionamento",
];

export function Step2Estrategia({ value, onChange }: Step2Props) {
  const objectives = value.objectives ?? [];
  const targetNetworks = value.targetNetworks ?? [];

  const toggleObjective = (v: string) => {
    const next = objectives.includes(v)
      ? objectives.filter((o) => o !== v)
      : [...objectives, v];
    const patch: Partial<EstrategiaAnswers> = { objectives: next };
    if (value.primaryObjective && !next.includes(value.primaryObjective)) {
      patch.primaryObjective = next[0];
    }
    onChange(patch);
  };

  const toggleNetwork = (v: string) => {
    const next = targetNetworks.includes(v)
      ? targetNetworks.filter((n) => n !== v)
      : [...targetNetworks, v];
    onChange({ targetNetworks: next });
  };

  return (
    <div className="space-y-5">
      <div>
        <label className={labelCls}>
          Objetivos do mês (selecione um ou mais)
        </label>
        <div className="flex flex-wrap gap-2">
          {OBJECTIVE_OPTIONS.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => toggleObjective(o)}
              className={chipButtonCls(objectives.includes(o))}
            >
              {o}
            </button>
          ))}
        </div>
      </div>

      {objectives.length > 0 && (
        <div>
          <label className={labelCls}>Objetivo principal</label>
          <select
            value={value.primaryObjective ?? ""}
            onChange={(e) => onChange({ primaryObjective: e.target.value })}
            className={inputCls}
          >
            <option value="">Selecione…</option>
            {objectives.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Produto/serviço prioritário</label>
          <input
            value={value.priorityProduct ?? ""}
            onChange={(e) => onChange({ priorityProduct: e.target.value })}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Tom de comunicação</label>
          <input
            value={value.tone ?? ""}
            onChange={(e) => onChange({ tone: e.target.value })}
            placeholder="Ex.: descontraído, técnico, aspiracional…"
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}>
          Público-alvo <span className="text-red-400">*</span>
        </label>
        <textarea
          value={value.targetAudience ?? ""}
          onChange={(e) => onChange({ targetAudience: e.target.value })}
          rows={2}
          className={`${inputCls} resize-none`}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Região/cidade</label>
          <input
            value={value.region ?? ""}
            onChange={(e) => onChange({ region: e.target.value })}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Chamada para ação preferencial</label>
          <input
            value={value.ctaPreference ?? ""}
            onChange={(e) => onChange({ ctaPreference: e.target.value })}
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}>
          Promoções, lançamentos ou eventos no período
        </label>
        <textarea
          value={value.promotions ?? ""}
          onChange={(e) => onChange({ promotions: e.target.value })}
          rows={2}
          className={`${inputCls} resize-none`}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Restrições de conteúdo</label>
          <textarea
            value={value.restrictions ?? ""}
            onChange={(e) => onChange({ restrictions: e.target.value })}
            rows={2}
            className={`${inputCls} resize-none`}
          />
        </div>
        <div>
          <label className={labelCls}>Temas/palavras proibidos</label>
          <textarea
            value={value.bannedTopics ?? ""}
            onChange={(e) => onChange({ bannedTopics: e.target.value })}
            rows={2}
            className={`${inputCls} resize-none`}
          />
        </div>
      </div>

      <div>
        <label className={labelCls}>
          Concorrentes ou referências a considerar
        </label>
        <textarea
          value={value.competitors ?? ""}
          onChange={(e) => onChange({ competitors: e.target.value })}
          rows={2}
          className={`${inputCls} resize-none`}
        />
      </div>

      <div>
        <label className={labelCls}>Redes que vão receber o conteúdo</label>
        <div className="flex flex-wrap gap-2">
          {NETWORKS.filter((n) => n.value !== "EMAIL").map((n) => (
            <button
              key={n.value}
              type="button"
              onClick={() => toggleNetwork(n.value)}
              className={chipButtonCls(targetNetworks.includes(n.value))}
            >
              {n.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
