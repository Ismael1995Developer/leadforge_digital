"use client";

/**
 * "Projeto relacionado (opcional)" do portal público de chamados.
 *
 * Lista só o que `GET /api/chamados/projetos` devolve: projetos liberados
 * pelo admin e em Beta ou garantia válida, com referência opaca. Escolher um
 * deles gera apenas PEDIDO de vínculo — quem decide bug/melhoria, cobrança e
 * garantia é a equipe na triagem. Nunca bloqueia a abertura: sem projetos, ou
 * se a lista falhar, o chamado abre normalmente.
 */

import { useEffect, useState } from "react";

export interface PortalProjectOption {
  ref: string;
  name: string;
  phase: "BETA" | "WARRANTY";
  /** YYYY-MM-DD, só na garantia. */
  warrantyEndsAt: string | null;
}

/** Valor do "Não sei / Não tenho certeza" — nunca vira `projectRef`. */
export const PROJECT_UNKNOWN = "__nao_sei__";

export const PORTAL_PHASE_LABELS: Record<PortalProjectOption["phase"], string> =
  {
    BETA: "Beta / Homologação",
    WARRANTY: "Garantia",
  };

export function portalPhaseLabel(p: PortalProjectOption): string {
  if (p.phase === "WARRANTY" && p.warrantyEndsAt) {
    const [y, m, d] = p.warrantyEndsAt.split("-");
    return `Garantia até ${d}/${m}/${y}`;
  }
  return PORTAL_PHASE_LABELS[p.phase];
}

/** `projectRef` a enviar: só uma referência de fato escolhida. */
export function projectRefToSend(value: string): string | undefined {
  return value && value !== PROJECT_UNKNOWN ? value : undefined;
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; projects: PortalProjectOption[] }
  | { status: "unavailable" };

export function PortalProjectSelect({
  space,
  value,
  onChange,
  inputCls,
  labelCls,
}: {
  space: string;
  value: string;
  onChange: (value: string) => void;
  inputCls: string;
  labelCls: string;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    fetch(`/api/chamados/projetos?space=${encodeURIComponent(space)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!active) return;
        setState(
          Array.isArray(j?.projects)
            ? { status: "ready", projects: j.projects }
            : { status: "unavailable" },
        );
      })
      .catch(() => {
        if (active) setState({ status: "unavailable" });
      });
    return () => {
      active = false;
    };
  }, [space]);

  const projects = state.status === "ready" ? state.projects : [];
  const disabled = state.status !== "ready" || projects.length === 0;

  return (
    <div>
      <label className={labelCls} htmlFor="ticket-project">
        Projeto relacionado (opcional)
      </label>
      <select
        id="ticket-project"
        className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
        value={disabled ? "" : value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">
          {state.status === "loading"
            ? "Carregando projetos…"
            : "Selecione um projeto"}
        </option>
        {projects.length > 0 && (
          <option value={PROJECT_UNKNOWN}>Não sei / Não tenho certeza</option>
        )}
        {projects.map((p) => (
          <option key={p.ref} value={p.ref}>
            {p.name} — {portalPhaseLabel(p)}
          </option>
        ))}
      </select>
      <p className="mt-1 text-[11px] text-navy-100/40">
        {state.status === "ready" && projects.length === 0
          ? "Nenhum projeto em Beta ou Garantia disponível no momento. Você pode abrir o chamado normalmente."
          : state.status === "unavailable"
            ? "Não foi possível carregar os projetos agora. Você pode abrir o chamado normalmente."
            : "Se não souber, deixe em branco. Nossa equipe confirma o vínculo na análise."}
      </p>
    </div>
  );
}
