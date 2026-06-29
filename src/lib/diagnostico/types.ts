/**
 * Tipos do Diagnóstico Digital (LeadForge OS — captação / Fase 2).
 * Análise sem IA: checagens HTTP/HTML do site informado pelo visitante.
 */

export type CheckStatus = "pass" | "warn" | "fail";

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface DiagnosticResult {
  /** URL final auditada (normalizada). */
  url: string;
  /** Conseguimos acessar o site? */
  reachable: boolean;
  /** Nota geral 0–100. */
  score: number;
  /** Tempo de resposta (ms), quando acessível. */
  responseMs: number | null;
  checks: DiagnosticCheck[];
  /** Frase-resumo do resultado. */
  summary: string;
}
