/**
 * Web Vitals reais do site para o Umami (Feature-045.14) — a parte pura.
 *
 * Só as três métricas do Core Web Vitals (LCP, INP, CLS): cada visita gera no
 * máximo três eventos. Vai a página (só o caminho, sem query string) e o tipo
 * de rede do navegador (`4g`, `3g`…), nada que identifique a pessoa.
 */

export const WEB_VITAL_EVENT = "web-vital";
const TRACKED = new Set(["LCP", "INP", "CLS"]);

export interface WebVitalMetric {
  name: string;
  value: number;
  rating?: string;
}

export interface WebVitalEvent {
  name: typeof WEB_VITAL_EVENT;
  data: {
    metrica: string;
    /** ms para LCP/INP; CLS × 1000 (ex.: 0,05 → 50). */
    valor: number;
    nota: string;
    pagina: string;
    rede: string;
  };
}

export function webVitalEvent(
  metric: WebVitalMetric,
  pathname: string,
  effectiveType?: string | null,
): WebVitalEvent | null {
  if (!TRACKED.has(metric.name) || !Number.isFinite(metric.value)) return null;
  const valor = Math.round(
    metric.name === "CLS" ? metric.value * 1000 : metric.value,
  );
  return {
    name: WEB_VITAL_EVENT,
    data: {
      metrica: metric.name,
      valor,
      nota: metric.rating ?? "desconhecida",
      pagina: pathname.split("?")[0].split("#")[0] || "/",
      rede: effectiveType || "desconhecida",
    },
  };
}
