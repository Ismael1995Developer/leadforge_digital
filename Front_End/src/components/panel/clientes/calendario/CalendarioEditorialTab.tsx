"use client";

import { useEffect, useState, useCallback } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { MONTHS } from "@backend/lib/campanhas/constants";
import {
  getDatasComemorativasDoMes,
  mergeCustomHolidays,
  type DataComemorativa,
} from "@backend/lib/calendario-editorial/datas-comemorativas";
import type { ContentPostDTO } from "@backend/lib/calendario-editorial/types";
import { CalendarioGrid } from "./CalendarioGrid";
import { PostFormModal } from "./PostFormModal";
import { PlanejamentoButtons } from "./planejamento/PlanejamentoButtons";

interface CalendarioEditorialTabProps {
  clientId: string;
  clientName: string;
  clientProfile: {
    segment?: string | null;
    city?: string | null;
    state?: string | null;
  };
}

const YEAR_RANGE = 2; // anos pra trás/frente do ano atual no seletor

export function CalendarioEditorialTab({
  clientId,
  clientName,
  clientProfile,
}: CalendarioEditorialTabProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [posts, setPosts] = useState<ContentPostDTO[]>([]);
  const [customHolidays, setCustomHolidays] = useState<
    { monthDay: string; nome: string }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<{
    date: string;
    existing?: ContentPostDTO | null;
    defaultDescription?: string;
  } | null>(null);

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/painel/clientes/${clientId}/calendario?year=${year}&month=${month}`,
      );
      if (res.ok) {
        const json = await res.json();
        setPosts(json.posts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [clientId, year, month]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  useEffect(() => {
    fetch("/api/painel/configuracoes/datas-comemorativas")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.holidays) setCustomHolidays(j.holidays);
      })
      .catch(() => {});
  }, []);

  const goPrevMonth = () => {
    if (month === 1) {
      setMonth(12);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (month === 12) {
      setMonth(1);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const builtInHolidays = getDatasComemorativasDoMes(year, month);
  const holidays: DataComemorativa[] = mergeCustomHolidays(
    year,
    builtInHolidays,
    customHolidays.filter((c) =>
      c.monthDay.startsWith(`${String(month).padStart(2, "0")}-`),
    ),
  );

  const yearOptions = Array.from(
    { length: YEAR_RANGE * 2 + 1 },
    (_, i) => now.getFullYear() - YEAR_RANGE + i,
  );

  const handleSaved = (post: ContentPostDTO) => {
    setPosts((prev) => {
      const exists = prev.some((p) => p.id === post.id);
      const next = exists
        ? prev.map((p) => (p.id === post.id ? post : p))
        : [...prev, post];
      // Se a data mudou pra fora do mês visível, remove da lista local.
      return next.filter((p) =>
        p.date.startsWith(`${year}-${String(month).padStart(2, "0")}`),
      );
    });
    setModal(null);
  };

  const handleDeleted = (id: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== id));
    setModal(null);
  };

  const handleMediaChange = (
    postId: string,
    media: ContentPostDTO["media"],
  ) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, media } : p)),
    );
  };

  return (
    <div>
      <PlanejamentoButtons
        clientId={clientId}
        clientName={clientName}
        clientProfile={clientProfile}
        year={year}
        month={month}
        onPlanApplied={fetchPosts}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goPrevMonth}
            aria-label="Mês anterior"
            className="rounded-lg border border-white/10 p-2 text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
          >
            {MONTHS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={goNextMonth}
            aria-label="Próximo mês"
            className="rounded-lg border border-white/10 p-2 text-navy-100/70 hover:bg-white/5 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {loading && (
            <Loader2 className="h-4 w-4 animate-spin text-navy-100/40" />
          )}
        </div>
      </div>

      <CalendarioGrid
        year={year}
        month={month}
        posts={posts}
        holidays={holidays}
        onNewClick={(date) => setModal({ date })}
        onPostClick={(post) => setModal({ date: post.date, existing: post })}
        onHolidayClick={(date, nome) =>
          setModal({ date, defaultDescription: nome })
        }
      />

      {modal && (
        <PostFormModal
          clientId={clientId}
          date={modal.date}
          existing={modal.existing}
          defaultDescription={modal.defaultDescription}
          onClose={() => setModal(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
          onMediaChange={handleMediaChange}
        />
      )}
    </div>
  );
}
