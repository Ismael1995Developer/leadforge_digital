/**
 * Helpers de fetch do navegador pro Planejamento Editorial IA — falam com as
 * rotas do painel (`/api/painel/clientes/[id]/calendario/planejamento/*` e
 * `/api/painel/clientes/[id]/documentos/*`). Mesmo padrão de
 * `Back_end/src/lib/whatsapp/client.ts`. Client-safe — nunca importar `ai.ts`,
 * `pdf.ts` ou `repository.ts` (server-only) por aqui.
 */

import type { EditorialPdfOptions } from "./pdf-options";
import type {
  ClientDocumentDTO,
  ContentQuotas,
  EditorialPlanDraftResult,
  EditorialPlanDTO,
} from "./types";
import type { ConfirmPlanInput, WizardAnswersInput } from "./validation";
import type { ManualPlanResult } from "./manual-engine";
import type { ManualWizardAnswersInput } from "./manual-validation";

/** Erro de uma chamada ao Planejamento Editorial — carrega o corpo de erro da rota pra UI decidir a mensagem. */
export class PlanejamentoApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public issues?: unknown,
  ) {
    super(message);
    this.name = "PlanejamentoApiError";
  }
}

async function toJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erro ${res.status}`;
    let issues: unknown;
    try {
      const body = (await res.json()) as { error?: string; issues?: unknown };
      if (body?.error) message = body.error;
      issues = body?.issues;
    } catch {
      /* corpo não-JSON */
    }
    throw new PlanejamentoApiError(message, res.status, issues);
  }
  return (await res.json()) as T;
}

const base = (clientId: string) =>
  `/api/painel/clientes/${clientId}/calendario/planejamento`;

export interface PlanejamentoStatus {
  plan: EditorialPlanDTO | null;
  /** Quantidades vindas do contrato ativo, se configuradas (nunca inventadas). */
  contractQuotas: Partial<ContentQuotas> | null;
}

export async function fetchPlanejamentoStatus(
  clientId: string,
  year: number,
  month: number,
  signal?: AbortSignal,
): Promise<PlanejamentoStatus> {
  return toJson<PlanejamentoStatus>(
    await fetch(`${base(clientId)}?year=${year}&month=${month}`, { signal }),
  );
}

export async function fetchPlanById(
  clientId: string,
  planId: string,
): Promise<EditorialPlanDTO> {
  const data = await toJson<{ plan: EditorialPlanDTO }>(
    await fetch(`${base(clientId)}/${planId}`),
  );
  return data.plan;
}

export async function generatePlanDraft(
  clientId: string,
  answers: WizardAnswersInput,
  signal?: AbortSignal,
): Promise<EditorialPlanDraftResult> {
  const data = await toJson<{ draft: EditorialPlanDraftResult }>(
    await fetch(`${base(clientId)}/gerar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(answers),
      signal,
    }),
  );
  return data.draft;
}

/**
 * Monta o planejamento por regras determinísticas (sem IA) — cálculo
 * síncrono no servidor, sem chamada a provedor de IA. Devolve o resultado
 * (sucesso ou conflito de distribuição); nunca grava — sempre passa pela
 * pré-visualização antes de salvar.
 */
export async function generateManualPlanDraft(
  clientId: string,
  answers: ManualWizardAnswersInput,
  signal?: AbortSignal,
): Promise<ManualPlanResult> {
  const data = await toJson<{ result: ManualPlanResult }>(
    await fetch(`${base(clientId)}/gerar-manual`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(answers),
      signal,
    }),
  );
  return data.result;
}

export interface ConfirmPlanResponse {
  plan: EditorialPlanDTO;
  keptFromPreviousCount: number;
}

export async function confirmPlan(
  clientId: string,
  payload: ConfirmPlanInput,
): Promise<ConfirmPlanResponse> {
  return toJson<ConfirmPlanResponse>(
    await fetch(`${base(clientId)}/confirmar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

export async function generatePlanDocument(
  clientId: string,
  planId: string,
  options: EditorialPdfOptions,
  supersedesId?: string,
): Promise<{ document: ClientDocumentDTO; downloadUrl: string }> {
  return toJson(
    await fetch(`${base(clientId)}/${planId}/documento`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ options, supersedesId }),
    }),
  );
}

export interface PdfLogoStatus {
  hasClientLogo: boolean;
  hasLeadforgeLogo: boolean;
}

export async function fetchLogoStatus(
  clientId: string,
  planId: string,
): Promise<PdfLogoStatus> {
  return toJson<PdfLogoStatus>(
    await fetch(`${base(clientId)}/${planId}/documento/logo-status`),
  );
}

export async function fetchClientDocuments(
  clientId: string,
): Promise<ClientDocumentDTO[]> {
  const data = await toJson<{ documents: ClientDocumentDTO[] }>(
    await fetch(`/api/painel/clientes/${clientId}/documentos`),
  );
  return data.documents;
}

export function documentDownloadUrl(clientId: string, docId: string): string {
  return `/api/painel/clientes/${clientId}/documentos/${docId}/download`;
}
