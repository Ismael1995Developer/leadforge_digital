"use client";

import { Plus } from "lucide-react";
import type { ContentPostDTO } from "@backend/lib/calendario-editorial/types";
import type { DataComemorativa } from "@backend/lib/calendario-editorial/datas-comemorativas";
import { PostChip } from "./PostChip";
import { HolidayChip } from "./HolidayChip";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

interface GridDay {
  date: string; // yyyy-mm-dd
  day: number;
  inMonth: boolean;
  isToday: boolean;
}

function buildGridDays(year: number, month: number): GridDay[] {
  const first = new Date(year, month - 1, 1);
  const gridStart = new Date(year, month - 1, 1 - first.getDay());
  const todayIso = new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd local

  const days: GridDay[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    days.push({
      date: iso,
      day: d.getDate(),
      inMonth: d.getMonth() === month - 1,
      isToday: iso === todayIso,
    });
  }
  return days;
}

interface CalendarioGridProps {
  year: number;
  month: number;
  posts: ContentPostDTO[];
  holidays: DataComemorativa[];
  onNewClick: (date: string) => void;
  onPostClick: (post: ContentPostDTO) => void;
  onHolidayClick: (date: string, nome: string) => void;
}

export function CalendarioGrid({
  year,
  month,
  posts,
  holidays,
  onNewClick,
  onPostClick,
  onHolidayClick,
}: CalendarioGridProps) {
  const days = buildGridDays(year, month);
  const postsByDay = new Map<string, ContentPostDTO[]>();
  for (const p of posts) {
    const list = postsByDay.get(p.date) ?? [];
    list.push(p);
    postsByDay.set(p.date, list);
  }
  const holidayByDay = new Map(holidays.map((h) => [h.date, h.nome]));

  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <div className="grid grid-cols-7 border-b border-white/10 bg-white/5">
        {WEEKDAYS.map((w) => (
          <div
            key={w}
            className="px-2 py-2 text-center text-xs font-semibold uppercase tracking-wide text-navy-100/50"
          >
            {w}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const dayPosts = postsByDay.get(d.date) ?? [];
          const holidayNome = holidayByDay.get(d.date);
          return (
            <div
              key={d.date}
              className={`group flex min-h-[110px] flex-col gap-1 border-b border-r border-white/5 p-1.5 ${
                d.inMonth ? "bg-transparent" : "bg-black/20"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                    d.isToday
                      ? "bg-cyan-400 text-navy-950"
                      : d.inMonth
                        ? "text-navy-100/70"
                        : "text-navy-100/30"
                  }`}
                >
                  {d.day}
                </span>
                <button
                  type="button"
                  onClick={() => onNewClick(d.date)}
                  aria-label="Novo item"
                  className="rounded p-0.5 text-navy-100/30 opacity-0 transition-opacity hover:bg-white/10 hover:text-white group-hover:opacity-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-col gap-1">
                {holidayNome && (
                  <HolidayChip
                    nome={holidayNome}
                    onClick={() => onHolidayClick(d.date, holidayNome)}
                  />
                )}
                {dayPosts.map((p) => (
                  <PostChip
                    key={p.id}
                    post={p}
                    onClick={() => onPostClick(p)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
