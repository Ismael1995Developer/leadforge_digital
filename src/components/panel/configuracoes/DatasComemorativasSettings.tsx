"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Calendar, Download, Plus, Trash2, Upload, X } from "lucide-react";

interface Holiday {
  id: string;
  monthDay: string;
  nome: string;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const MESES = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

function formatMonthDay(md: string): string {
  const [m, d] = md.split("-");
  return `${d}/${m}`;
}

export function DatasComemorativasSettings() {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [nome, setNome] = useState("");
  const [dia, setDia] = useState("");
  const [mes, setMes] = useState("01");
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/configuracoes/datas-comemorativas");
      if (res.ok) {
        const j = await res.json();
        setHolidays(j.holidays ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!nome.trim() || !dia.trim()) return;
    const dayNum = Number(dia);
    if (dayNum < 1 || dayNum > 31) return;
    const monthDay = `${mes}-${String(dayNum).padStart(2, "0")}`;
    setSaving(true);
    try {
      const res = await fetch("/api/painel/configuracoes/datas-comemorativas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthDay, nome: nome.trim() }),
      });
      if (res.ok) {
        setNome("");
        setDia("");
        setShowAdd(false);
        await load();
      } else {
        const j = await res.json().catch(() => null);
        setFeedback(j?.error ?? "Erro ao salvar.");
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!confirm("Remover esta data comemorativa?")) return;
    await fetch(`/api/painel/configuracoes/datas-comemorativas/${id}`, {
      method: "DELETE",
    });
    await load();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        "/api/painel/configuracoes/datas-comemorativas/importar",
        { method: "POST", body: fd },
      );
      const j = await res.json();
      if (res.ok) {
        setFeedback(
          `Importação concluída: ${j.created} adicionada(s), ${j.skipped} já existente(s).`,
        );
        await load();
      } else {
        setFeedback(j.error ?? "Erro na importação.");
      }
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const downloadTemplate = () => {
    const csv = "nome,dia\nDia do Programador,09-13\nDia do Amigo,07-20\n";
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "datas-comemorativas-modelo.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <p className="text-xs text-navy-100/40">
        Carregando datas comemorativas…
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowAdd(!showAdd)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-orange-400/30 px-3 py-1.5 text-xs font-medium text-orange-300 transition-colors hover:bg-orange-500/10"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar
        </button>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-400/30 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10">
          <Upload className="h-3.5 w-3.5" />
          {importing ? "Importando…" : "Importar Excel/CSV"}
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleImport}
            disabled={importing}
          />
        </label>

        <button
          type="button"
          onClick={downloadTemplate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
        >
          <Download className="h-3.5 w-3.5" />
          Modelo CSV
        </button>
      </div>

      {/* Add form */}
      {showAdd && (
        <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <input
              className={inputCls}
              placeholder="Nome da data"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
            <select
              className={inputCls}
              value={mes}
              onChange={(e) => setMes(e.target.value)}
            >
              {MESES.map((label, i) => (
                <option
                  key={i}
                  value={String(i + 1).padStart(2, "0")}
                  className="bg-navy-950"
                >
                  {label}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={31}
              className={inputCls}
              placeholder="Dia (1-31)"
              value={dia}
              onChange={(e) => setDia(e.target.value)}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={add}
                disabled={saving || !nome.trim() || !dia.trim()}
                className="flex-1 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-3 py-2 text-xs font-semibold text-white transition-transform hover:scale-[1.02] disabled:opacity-50"
              >
                {saving ? "Salvando…" : "Salvar"}
              </button>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-white/10 px-2 py-2 text-navy-100/60 hover:bg-white/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Feedback */}
      {feedback && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {feedback}
        </p>
      )}

      {/* List */}
      {holidays.length === 0 ? (
        <p className="text-xs text-navy-100/30">
          Nenhuma data customizada. As 24 datas padrão do Brasil continuam
          aparecendo no calendário editorial.
        </p>
      ) : (
        <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
          {holidays.map((h) => (
            <div
              key={h.id}
              className="flex items-center justify-between rounded-lg border border-white/5 bg-navy-950/30 px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-orange-400/60" />
                <span className="text-xs font-medium text-white">
                  {formatMonthDay(h.monthDay)}
                </span>
                <span className="text-xs text-navy-100/60">—</span>
                <span className="text-xs text-navy-100/80">{h.nome}</span>
              </div>
              <button
                type="button"
                onClick={() => void remove(h.id)}
                className="rounded p-1 text-red-400/50 transition-colors hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
