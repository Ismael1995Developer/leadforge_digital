/**
 * Formatação e medidas dos gráficos de relatório SEM o `recharts` (Feature-045.7):
 * as telas importam daqui o que não é gráfico, e o espaço reservado do
 * carregamento sob demanda (`LazyReportCharts`) usa as mesmas regras do
 * gráfico real — a tela não pula quando o gráfico chega.
 */

/** Eixo de duração em horas legíveis ("2,5h"), sem minutos quebrados. */
export function hoursTick(seconds: number): string {
  const h = seconds / 3600;
  if (h === 0) return "0h";
  return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1).replace(".", ",")}h`;
}

/** Altura do gráfico de barras: cresce com as linhas, entre 160 e 520 px. */
export function barChartHeight(rowCount: number, seriesCount: number): number {
  return Math.min(
    520,
    Math.max(160, rowCount * (seriesCount > 1 ? 34 : 28) + 40),
  );
}

/** O gráfico de barras desenha algo (senão mostra "sem dados"). */
export function hasBarData(rows: { values: number[] }[]): boolean {
  return rows.length > 0 && !rows.every((r) => r.values.every((v) => v === 0));
}

/** O gráfico de evolução desenha algo (senão mostra "sem movimento"). */
export function hasEvolutionData(points: { values: number[] }[]): boolean {
  return !points.every((p) => p.values.every((v) => v === 0));
}

/** Altura fixa do gráfico de evolução (`h-64`). */
export const EVOLUTION_CHART_HEIGHT = 256;
