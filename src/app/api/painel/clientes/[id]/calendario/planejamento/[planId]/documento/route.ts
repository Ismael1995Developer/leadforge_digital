/**
 * POST /api/painel/clientes/[id]/calendario/planejamento/[planId]/documento
 * — gera o PDF do planejamento pras opções marcadas, grava no volume e cria a
 * linha em `ClientDocument` (área "Arquivos" do cliente). Gerar de novo cria
 * uma nova versão (supersedesId) sem apagar a anterior.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@backend/lib/auth-guard";
import {
  handleApiError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
import {
  computeNextDocumentVersion,
  createClientDocument,
  getPlanById,
} from "@backend/lib/planejamento-editorial/repository";
import { generateEditorialPlanPdf } from "@backend/lib/planejamento-editorial/pdf";
import { buildPlanDocumentFileName } from "@backend/lib/planejamento-editorial/pdf-format";
import { resolvePdfLogos } from "@backend/lib/planejamento-editorial/pdf-assets";
import { DEFAULT_PDF_OPTIONS } from "@backend/lib/planejamento-editorial/pdf-options";
import { saveUpload } from "@backend/lib/uploads/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ id: string; planId: string }> };

const DOCUMENT_KIND = "PLANO_EDITORIAL_PDF";

const bodySchema = z.object({
  options: z
    .object({
      includeCover: z.boolean(),
      includeClientLogo: z.boolean(),
      includeLeadforgeLogo: z.boolean(),
      includeStrategicSummary: z.boolean(),
      includeMonthlyCalendar: z.boolean(),
      includeContentDescriptions: z.boolean(),
      includeReelScripts: z.boolean(),
      includeStorySequences: z.boolean(),
      includeSeasonalDates: z.boolean(),
      includeApprovalArea: z.boolean(),
      detailLevel: z.enum(["resumido", "detalhado"]),
    })
    .default(DEFAULT_PDF_OPTIONS),
  /** Documento anterior sendo substituído por esta nova versão (opcional). */
  supersedesId: z.string().optional(),
});

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await requireAuth();
    const { id, planId } = await params;

    const plan = await getPlanById(planId);
    if (plan.clientId !== id)
      throw new ForbiddenError("Planejamento não pertence a este cliente.");

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    // Versão calculada ANTES de gerar os bytes: entra no nome do arquivo e na
    // capa do PDF ("Versão N"), e é reaproveitada (não recalculada) por
    // createClientDocument.
    const version = await computeNextDocumentVersion(
      id,
      parsed.data.supersedesId,
    );
    const logos = await resolvePdfLogos(id);

    const bytes = await generateEditorialPlanPdf(
      plan,
      parsed.data.options,
      { companyName: client.companyName, segment: client.segment },
      { logos, version },
    );

    const fileName = buildPlanDocumentFileName({
      clientName: client.companyName,
      year: plan.year,
      month: plan.month,
      version,
    });
    const file = new File([new Uint8Array(bytes)], fileName, {
      type: "application/pdf",
    });
    const saved = await saveUpload(file, `clientes/${id}/planejamento`);

    const doc = await createClientDocument({
      clientId: id,
      kind: DOCUMENT_KIND,
      planId,
      fileName: saved.fileName,
      filePath: saved.filePath,
      mimeType: saved.mimeType,
      size: saved.size,
      formatOptions: parsed.data.options,
      createdById: user.id,
      supersedesId: parsed.data.supersedesId,
      version,
    });

    return NextResponse.json(
      {
        document: doc,
        downloadUrl: `/api/painel/clientes/${id}/documentos/${doc.id}/download`,
      },
      { status: 201 },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
