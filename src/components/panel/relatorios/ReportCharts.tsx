"use client";

/**
 * Gráficos dos relatórios (Fase C3) — recharts, a mesma biblioteca de
 * `DashboardCharts`. Os dados chegam prontos do servidor (agrupados no
 * banco); aqui é só desenho. Clicar numa barra com `href` abre a lista
 * filtrada correspondente; a mesma navegação existe por link nas tabelas,
 * para quem usa teclado.
 */

import { useRouter } from "next/navigation";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ReportEmpty } from "./ReportFrame";

export const CHART_COLORS = ["#fb923c", "#38bdf8", "#34d399", "#a78bfa"];

const tooltipStyle = {
  background: "#123a63",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 10,
  color: "white",
  fontSize: 12,
};

const tick = { fill: "rgba(209,233,255,0.7)", fontSize: 11 };

/** Rótulo longo (nome de projeto) não pode ser cortado pela borda do eixo:
 *  abrevia no eixo e o tooltip mostra o nome inteiro. */
function shortLabel(value: unknown, max = 20): string {
  const text = String(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Eixo de duração em horas legíveis ("2,5h"), sem minutos quebrados. */
export function hoursTick(seconds: number): string {
  const h = seconds / 3600;
  if (h === 0) return "0h";
  return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1).replace(".", ",")}h`;
}

export interface ChartRow {
  label: string;
  values: number[];
  href?: string | null;
}

export function ReportBarChart({
  rows,
  series,
  format = (n) => String(n),
  axisFormat = format,
  emptyText = "Sem dados no período.",
  ariaLabel,
}: {
  rows: ChartRow[];
  series: string[];
  /** Tooltip. */
  format?: (n: number) => string;
  /** Marcas do eixo (padrão: o mesmo do tooltip). */
  axisFormat?: (n: number) => string;
  emptyText?: string;
  ariaLabel: string;
}) {
  const router = useRouter();
  if (rows.length === 0 || rows.every((r) => r.values.every((v) => v === 0))) {
    return <ReportEmpty>{emptyText}</ReportEmpty>;
  }
  const data = rows.map((r) => ({
    label: r.label,
    href: r.href ?? null,
    ...Object.fromEntries(series.map((s, i) => [s, r.values[i] ?? 0])),
  }));
  const height = Math.min(
    520,
    Math.max(160, rows.length * (series.length > 1 ? 34 : 28) + 40),
  );

  return (
    <div
      className="w-full"
      style={{ height }}
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
          accessibilityLayer
        >
          <CartesianGrid horizontal={false} stroke="rgba(255,255,255,0.08)" />
          <XAxis
            type="number"
            tick={tick}
            allowDecimals={false}
            tickFormatter={(v) => axisFormat(Number(v))}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={140}
            axisLine={false}
            tickLine={false}
            tick={tick}
            tickFormatter={(v) => shortLabel(v)}
          />
          <Tooltip
            cursor={{ fill: "rgba(255,255,255,0.04)" }}
            contentStyle={tooltipStyle}
            formatter={(value, name) => [format(Number(value)), String(name)]}
          />
          {series.length > 1 && (
            <Legend
              wrapperStyle={{ fontSize: 11, color: "#d1e9ff" }}
              itemSorter={null}
            />
          )}
          {series.map((s, i) => (
            <Bar
              key={s}
              dataKey={s}
              // Sem animação: ao imprimir o gráfico remede e a animação
              // recomeçaria do zero, saindo vazio no papel.
              isAnimationActive={false}
              fill={CHART_COLORS[i % CHART_COLORS.length]}
              radius={[0, 6, 6, 0]}
              minPointSize={2}
              cursor={rows.some((r) => r.href) ? "pointer" : undefined}
              onClick={(entry: unknown) => {
                const href = (entry as { payload?: { href?: string | null } })
                  ?.payload?.href;
                if (href) router.push(href);
              }}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ReportEvolutionChart({
  points,
  series,
  format = (n) => String(n),
  axisFormat = format,
  ariaLabel,
}: {
  points: { label: string; values: number[] }[];
  series: string[];
  format?: (n: number) => string;
  axisFormat?: (n: number) => string;
  ariaLabel: string;
}) {
  if (points.every((p) => p.values.every((v) => v === 0))) {
    return <ReportEmpty>Sem movimento no período.</ReportEmpty>;
  }
  const data = points.map((p) => ({
    label: p.label,
    ...Object.fromEntries(series.map((s, i) => [s, p.values[i] ?? 0])),
  }));
  return (
    <div className="h-64 w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 4, right: 8, bottom: 0, left: -12 }}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" />
          <XAxis
            dataKey="label"
            tick={tick}
            interval="preserveStartEnd"
            minTickGap={8}
          />
          <YAxis
            tick={tick}
            allowDecimals={false}
            tickFormatter={(v) => axisFormat(Number(v))}
            width={56}
          />
          <Tooltip
            cursor={{ fill: "rgba(255,255,255,0.04)" }}
            contentStyle={tooltipStyle}
            formatter={(value, name) => [format(Number(value)), String(name)]}
          />
          <Legend
            wrapperStyle={{ fontSize: 11, color: "#d1e9ff" }}
            itemSorter={null}
          />
          {series.map((s, i) => (
            <Bar
              key={s}
              dataKey={s}
              // Sem animação: ao imprimir o gráfico remede e a animação
              // recomeçaria do zero, saindo vazio no papel.
              isAnimationActive={false}
              fill={CHART_COLORS[i % CHART_COLORS.length]}
              radius={[4, 4, 0, 0]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
