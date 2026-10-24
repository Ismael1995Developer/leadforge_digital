"use client";

import { useEffect, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { brl } from "@backend/lib/financeiro/format";

type Base = "month" | "accumulated";

interface Summary {
  lucroMes: number;
  lucroAcumulado: number;
  saldoCaixa: number;
  socios: { nome: string; percent: number }[];
  year: number;
  month: number;
}

const MONTHS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

export function DistribuicaoModal({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [base, setBase] = useState<Base>("month");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 403: falta de permissão é explicada como tal, não como "erro". */
  const [denied, setDenied] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/painel/financeiro/distribuicao-lucro");
        if (res.ok) {
          const j = (await res.json()) as Summary;
          setSummary(j);
          // Pré-seleciona a base que tem valor: mês se >0, senão acumulado.
          setBase(j.lucroMes > 0 ? "month" : "accumulated");
          return;
        }
        const j = await res.json().catch(() => null);
        if (res.status === 403) {
          setDenied(
            j?.error ||
              "Distribuição de lucro é restrita ao responsável pela conta e a quem ele liberar.",
          );
        } else {
          setError(j?.error || "Não foi possível carregar o resumo.");
        }
      } catch {
        setError("Não foi possível carregar o resumo — verifique a conexão.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const baseValue =
    summary && base === "month"
      ? summary.lucroMes
      : (summary?.lucroAcumulado ?? 0);
  const totalPercent =
    summary?.socios.reduce((acc, s) => acc + s.percent, 0) ?? 0;

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/painel/financeiro/distribuicao-lucro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base }),
      });
      const j = await res.json();
      if (res.ok) {
        const n: number = j.created ?? 0;
        onDone(
          n === 0
            ? "Nenhuma distribuição gerada (sem lucro na base escolhida ou já lançada)."
            : `${n} distribuição${n === 1 ? "" : "ões"} de lucro gerada${n === 1 ? "" : "s"}.`,
        );
        onClose();
      } else {
        setError(j.error || "Não foi possível gerar a distribuição.");
      }
    } finally {
      setSaving(false);
    }
  };

  const monthLabel = summary
    ? `${MONTHS[summary.month - 1]} de ${summary.year}`
    : "";

  return (
    <Modal title="Distribuir lucro aos sócios" onClose={onClose}>
      {loading ? (
        <p className="text-sm text-navy-100/50">Carregando resumo...</p>
      ) : denied ? (
        <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          <p className="font-medium">Sem permissão</p>
          <p className="mt-1 text-amber-100/80">{denied}</p>
          <p className="mt-2 text-xs text-amber-100/60">
            O responsável pela conta libera em Configurações › Usuários › Acesso
            ao Financeiro.
          </p>
        </div>
      ) : !summary ? (
        <p className="text-sm text-red-300">
          {error || "Resumo indisponível."}
        </p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3 text-center">
            <Stat label="Lucro do mês" value={summary.lucroMes} />
            <Stat label="Lucro acumulado" value={summary.lucroAcumulado} />
            <Stat label="Saldo de caixa" value={summary.saldoCaixa} />
          </div>

          {summary.socios.length === 0 ? (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              Nenhum sócio com percentual definido neste espaço. Cadastre o
              vínculo de sócio (% do lucro) em Usuários.
            </p>
          ) : (
            <>
              <div>
                <p className="mb-2 text-sm font-medium text-white">
                  Base da distribuição
                </p>
                <div className="space-y-2">
                  <BaseOption
                    checked={base === "month"}
                    onChange={() => setBase("month")}
                    title={`Lucro do mês (${monthLabel})`}
                    value={summary.lucroMes}
                  />
                  <BaseOption
                    checked={base === "accumulated"}
                    onChange={() => setBase("accumulated")}
                    title="Lucro acumulado disponível"
                    value={summary.lucroAcumulado}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-navy-100/50">
                  Prévia — base {brl.format(Math.max(0, baseValue))}
                </p>
                <ul className="space-y-1 text-sm">
                  {summary.socios.map((s) => (
                    <li
                      key={s.nome}
                      className="flex items-center justify-between"
                    >
                      <span className="text-navy-100/70">
                        {s.nome} · {s.percent}%
                      </span>
                      <span className="font-medium text-emerald-300">
                        {brl.format(Math.max(0, baseValue) * (s.percent / 100))}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 border-t border-white/10 pt-2 text-xs text-navy-100/40">
                  Total distribuído: {totalPercent}% ·{" "}
                  {brl.format(Math.max(0, baseValue) * (totalPercent / 100))}
                  {totalPercent < 100
                    ? ` · ${100 - totalPercent}% fica retido em caixa`
                    : ""}
                </p>
              </div>

              {baseValue <= 0 && (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                  A base escolhida está zerada. Se o mês não teve lucro, tente a
                  base <strong>Lucro acumulado disponível</strong>.
                </p>
              )}
              {error && <p className="text-sm text-red-300">{error}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-white/15 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirm}
                  disabled={saving || baseValue <= 0}
                  className="rounded-lg bg-emerald-500/90 px-5 py-2 text-sm font-semibold text-navy-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                >
                  {saving ? "Distribuindo..." : "Distribuir"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <p className="text-[11px] uppercase tracking-wide text-navy-100/50">
        {label}
      </p>
      <p
        className={`mt-1 text-base font-bold ${value >= 0 ? "text-emerald-300" : "text-red-300"}`}
      >
        {brl.format(value)}
      </p>
    </div>
  );
}

function BaseOption({
  checked,
  onChange,
  title,
  value,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  value: number;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 transition-colors ${
        checked
          ? "border-emerald-400/50 bg-emerald-500/10"
          : "border-white/10 hover:bg-white/5"
      }`}
    >
      <span className="flex items-center gap-2 text-sm text-white">
        <input
          type="radio"
          checked={checked}
          onChange={onChange}
          className="accent-emerald-400"
        />
        {title}
      </span>
      <span
        className={`text-sm font-medium ${value > 0 ? "text-emerald-300" : "text-navy-100/40"}`}
      >
        {brl.format(value)}
      </span>
    </label>
  );
}
