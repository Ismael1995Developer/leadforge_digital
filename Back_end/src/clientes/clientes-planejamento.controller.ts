/**
 * NestJS do domínio clientes — planejamento editorial (fase 8).
 *
 * Controller fino sobre `lib/planejamento-editorial`. NUNCA importa os
 * módulos de IA (`./ai`, `aiConfigured`): a geração por IA mora em
 * `clientes-ia.controller`; aqui o `gerar-manual` é cálculo 100% local.
 *
 * Ordem das rotas: as estáticas (`confirmar`, `gerar-manual`) vêm antes de
 * `:planId`.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "@backend/lib/api";
import { getClient } from "@backend/lib/clientes/repository";
import { buildManualPlan } from "@backend/lib/planejamento-editorial/manual-engine";
import { manualWizardAnswersSchema } from "@backend/lib/planejamento-editorial/manual-validation";
import {
  resolvePdfLogos,
  getPdfLogoStatus,
} from "@backend/lib/planejamento-editorial/pdf-assets";
import { generateEditorialPlanPdf } from "@backend/lib/planejamento-editorial/pdf";
import { buildPlanDocumentFileName } from "@backend/lib/planejamento-editorial/pdf-format";
import { DEFAULT_PDF_OPTIONS } from "@backend/lib/planejamento-editorial/pdf-options";
import {
  computeNextDocumentVersion,
  confirmPlanTransaction,
  createClientDocument,
  getActiveContractQuotas,
  getCurrentPlan,
  getPlanById,
} from "@backend/lib/planejamento-editorial/repository";
import { confirmPlanSchema } from "@backend/lib/planejamento-editorial/validation";
import { saveUpload } from "@backend/lib/uploads/storage";
import { type Query_, texto, usuarioAutenticado } from "./clientes.http";

const DOCUMENT_KIND = "PLANO_EDITORIAL_PDF";

const documentoSchema = z.object({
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

/** O plano precisa pertencer ao cliente da URL. */
async function planoDoCliente(clientId: string, planId: string) {
  const plan = await getPlanById(planId);
  if (plan.clientId !== clientId) {
    throw new ForbiddenError("Planejamento não pertence a este cliente.");
  }
  return plan;
}

@Controller("api/painel/clientes")
export class ClientesPlanejamentoController {
  /** Plano ATUAL do ano/mês (ou null) + quantidades contratadas ativas. */
  @Get(":id/calendario/planejamento")
  async planoAtual(@Param("id") id: string, @Query() query: Query_) {
    await usuarioAutenticado();
    const year = Number(texto(query.year));
    const month = Number(texto(query.month));
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      throw new BadRequestError("year e month obrigatórios");
    }
    const [plan, contractQuotas] = await Promise.all([
      getCurrentPlan(id, year, month),
      getActiveContractQuotas(id),
    ]);
    return { plan, contractQuotas };
  }

  /** Grava plano + itens em transação e cria os ContentPost (409 em corrida). */
  @Post(":id/calendario/planejamento/confirmar")
  async confirmar(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = confirmPlanSchema.parse(body);
    return confirmPlanTransaction(id, parsed, user.id);
  }

  /**
   * Planejamento por regras determinísticas (sem IA). "Não deu pra cumprir as
   * regras" é resultado válido (`result.ok === false`), não erro HTTP.
   */
  @Post(":id/calendario/planejamento/gerar-manual")
  @HttpCode(200)
  async gerarManual(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();
    const parsed = manualWizardAnswersSchema.parse(body);

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    // Puro, síncrono, local — nenhuma chamada de rede nem de IA acontece aqui.
    return { result: buildManualPlan(parsed) };
  }

  @Get(":id/calendario/planejamento/:planId")
  async plano(@Param("id") id: string, @Param("planId") planId: string) {
    await usuarioAutenticado();
    return { plan: await planoDoCliente(id, planId) };
  }

  /** Indica se cliente/LeadForge têm logo (sem devolver bytes). */
  @Get(":id/calendario/planejamento/:planId/documento/logo-status")
  async logoStatus(@Param("id") id: string, @Param("planId") planId: string) {
    await usuarioAutenticado();
    await planoDoCliente(id, planId);
    return getPdfLogoStatus(id);
  }

  /**
   * Gera o PDF do planejamento, grava no volume e cria o `ClientDocument`.
   * Gerar de novo cria nova versão (supersedesId) sem apagar a anterior.
   */
  @Post(":id/calendario/planejamento/:planId/documento")
  async gerarDocumento(
    @Param("id") id: string,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const user = await usuarioAutenticado();

    const plan = await planoDoCliente(id, planId);
    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    const parsed = documentoSchema.parse(body ?? {});

    // Versão calculada ANTES de gerar os bytes: entra no nome do arquivo e na
    // capa do PDF ("Versão N") e é reaproveitada por `createClientDocument`.
    const version = await computeNextDocumentVersion(id, parsed.supersedesId);
    const logos = await resolvePdfLogos(id);

    const bytes = await generateEditorialPlanPdf(
      plan,
      parsed.options,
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
      formatOptions: parsed.options,
      createdById: user.id,
      supersedesId: parsed.supersedesId,
      version,
    });

    return {
      document: doc,
      downloadUrl: `/api/painel/clientes/${id}/documentos/${doc.id}/download`,
    };
  }
}
