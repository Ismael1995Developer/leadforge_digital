/**
 * NestJS do domínio CRM — funil e negócios (fase 8).
 *
 * Controller fino sobre `lib/crm` (board, negócios, diagnóstico, conversão em
 * Aquisição Digital, e-mail comercial). A regra de negócio — estágios
 * controlados pelo servidor, motivo de perda obrigatório, idempotência de
 * conversão/teste/e-mail — continua nos repositórios.
 * `API_NEST_PREFIXOS=/api/painel/crm` ativa o Nest; as rotas Next em
 * `api/painel/crm/**` foram removidas na Fase 11.
 *
 * Ordem das rotas: `options` (estático) vem ANTES de `:id`. Este controller é
 * o ÚLTIMO do módulo — `pipelines`, `contatos`, `catalogo`, `metas`, `kpis` e
 * `etapas` (controllers irmãos) precisam ser registrados antes dele.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { NotFoundError } from "@backend/lib/api";
import { BadRequestError } from "@backend/lib/api-errors";
import { logCommercialEvent } from "@backend/lib/comercial/eventos";
import {
  convertDealToAcquisition,
  startTrialForAcquisitionDeal,
} from "@backend/lib/crm/acquisition-conversion";
import {
  SuggestionCancelledError,
  suggestNextAction,
} from "@backend/lib/crm/ai/suggestion";
import { clientAbortSignal } from "../platform/client-abort";
import { commercialDiagnosisPatchSchema } from "@backend/lib/crm/commercial-diagnosis";
import {
  previewDealCommercialEmailDispatch,
  sendDealCommercialEmail,
} from "@backend/lib/crm/commercial-email";
import {
  concludeDiagnosis,
  concludeQualification,
  createDeal,
  extractAndSaveNeeds,
  getBoard,
  getDeal,
  getDealCommercialDiagnosis,
  getDealRecommendation,
  getDealTimeline,
  listDealOptions,
  markDealLostWithReason,
  moveDeal,
  saveDealCommercialDiagnosis,
  softDeleteDeal,
  updateDeal,
} from "@backend/lib/crm/repository";
import {
  DEAL_STAGE_LABELS,
  DEAL_TEMPERATURES,
  type DealTemperature,
} from "@backend/lib/crm/types";
import {
  createDealSchema,
  markDealLostSchema,
  moveDealSchema,
  updateDealSchema,
} from "@backend/lib/crm/validation";
import { incrementTemplateUsage } from "@backend/lib/templates/repository";
import { usuarioAutenticado } from "./crm-auth";

const whatsappSchema = z.object({
  jid: z.string().trim().min(1),
  text: z.string().trim().min(1).max(5000),
  contactName: z.string().trim().max(180).optional(),
  templateId: z.string().trim().max(40).optional(),
});

const semQuebraDeLinha = (v: string) => !/[\r\n]/.test(v);

const emailSchema = z.object({
  recipient: z.string().trim().email("Destinatário inválido").max(320),
  subject: z
    .string()
    .trim()
    .min(1, "Informe o assunto")
    .max(200)
    .refine(semQuebraDeLinha, "Assunto não pode conter quebra de linha"),
  body: z.string().trim().min(1, "Escreva a mensagem").max(20_000),
  templateId: z.string().trim().min(1).max(80).optional(),
  idempotencyKey: z.string().uuid("Chave de envio inválida"),
});

const converterAquisicaoSchema = z.object({
  sitePackageId: z.string().trim().min(1, "Escolha um pacote.").max(60),
});

@Controller("api/painel/crm")
export class CrmDealsController {
  /** Funil agrupado por estágio (+ filtros). */
  @Get()
  async board(
    @Query("q") q?: string,
    @Query("clientId") clientId?: string,
    @Query("assigneeId") assigneeId?: string,
    @Query("pipelineId") pipelineId?: string,
    @Query("temperature") temperatureParam?: string,
    @Query("tag") tag?: string,
    @Query("source") source?: string,
    @Query("nextAction") nextActionParam?: string,
    @Query("closedLimit") closedLimitParam?: string,
  ) {
    await usuarioAutenticado();
    const temperature = DEAL_TEMPERATURES.includes(
      temperatureParam as DealTemperature,
    )
      ? (temperatureParam as DealTemperature)
      : undefined;
    const nextAction =
      nextActionParam === "OVERDUE" || nextActionParam === "NONE"
        ? nextActionParam
        : undefined;
    const board = await getBoard(
      pipelineId?.trim() || undefined,
      {
        q: q?.trim() || undefined,
        clientId: clientId?.trim() || undefined,
        assigneeId: assigneeId?.trim() || undefined,
        temperature,
        tag: tag?.trim() || undefined,
        source: source?.trim() || undefined,
        nextAction,
      },
      {
        // Feature-045.5: quantos fechados (Ganho/Perdido) carregar; o
        // repositório aplica padrão e teto.
        closedLimit: closedLimitParam ? Number(closedLimitParam) : undefined,
      },
    );
    return { board };
  }

  /** Cria um negócio/lead. */
  @Post()
  @HttpCode(201)
  async criar(@Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = createDealSchema.parse(body);
    const deal = await createDeal(parsed, user.id);
    return { deal };
  }

  // ── Caminhos estáticos: antes de `:id` ────────────────────────────────

  /** Lista leve e limitada (id, title, clientId) para selects com busca. */
  @Get("options")
  async opcoes(@Query("q") q?: string) {
    await usuarioAutenticado();
    const deals = await listDealOptions(q?.trim() || undefined);
    return { deals };
  }

  // ── Por id ────────────────────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    await usuarioAutenticado();
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    return { deal };
  }

  @Patch(":id")
  async atualizar(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = updateDealSchema.parse(body);
    const deal = await updateDeal(id, parsed, user.id);
    return { deal };
  }

  @Delete(":id")
  async apagar(@Param("id") id: string) {
    await usuarioAutenticado();
    await softDeleteDeal(id);
    return { ok: true };
  }

  /** Drag-and-drop: troca estágio + posição. */
  @Patch(":id/mover")
  async mover(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = moveDealSchema.parse(body);
    await moveDeal(id, parsed.stageId, parsed.position, user.id);
    return { ok: true };
  }

  /** Única forma de gravar "Perdido" a partir do painel (exige motivo). */
  @Post(":id/perder")
  @HttpCode(200)
  async perder(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = markDealLostSchema.parse(body);
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    const updated = await markDealLostWithReason(
      deal.id,
      deal.tenantId,
      deal.space,
      parsed.lossReasonId,
      user.id,
    );
    return { deal: updated };
  }

  /** Histórico do negócio (aba "Histórico"). */
  @Get(":id/timeline")
  async timeline(@Param("id") id: string) {
    await usuarioAutenticado();
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");
    const events = await getDealTimeline(id);
    return { events };
  }

  /** Registra na timeline que um WhatsApp foi enviado (o envio já ocorreu). */
  @Post(":id/whatsapp")
  @HttpCode(200)
  async whatsapp(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");

    const { jid, text, contactName, templateId } = whatsappSchema.parse(body);

    await logCommercialEvent({
      tenantId: deal.tenantId,
      space: deal.space,
      type: "deal.whatsapp_sent",
      message: `WhatsApp enviado${contactName ? ` para ${contactName}` : ""}: "${text.slice(0, 140)}${text.length > 140 ? "…" : ""}"`,
      dealId: deal.id,
      userId: user.id,
      metadata: { jid, templateId: templateId ?? null },
    });

    if (templateId) {
      await incrementTemplateUsage(templateId).catch(() => undefined);
    }
    return { ok: true };
  }

  /** Sugestão de próxima ação via Ollama local. */
  @Post(":id/sugestao")
  @HttpCode(200)
  async sugestao(
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await usuarioAutenticado();
    // Feature-045.11: "Cancelar" (ou fechar a aba) interrompe o Ollama.
    const signal = clientAbortSignal(res);
    const deal = await getDeal(id);
    if (!deal) throw new NotFoundError("Negócio não encontrado");

    const timeline = await getDealTimeline(id);
    const daysInStage = Math.floor(
      (Date.now() - new Date(deal.updatedAt).getTime()) / 86_400_000,
    );

    try {
      return await suggestNextAction(
        {
          title: deal.title,
          stageName: deal.stageName ?? DEAL_STAGE_LABELS[deal.stage],
          temperature: deal.temperature,
          daysInStage,
          clientName: deal.clientName,
          objectionName: deal.objectionName,
          recentEvents: timeline.slice(0, 5).map((e) => e.message),
        },
        signal,
      );
    } catch (erro) {
      // Ninguém mais espera a resposta: não é falha (nem 500 no log).
      if (erro instanceof SuggestionCancelledError) return { cancelled: true };
      throw erro;
    }
  }

  /** Serviços/combos do catálogo recomendados pelo `needsProfile` salvo. */
  @Get(":id/recomendacao")
  async recomendacao(@Param("id") id: string) {
    await usuarioAutenticado();
    const recommendation = await getDealRecommendation(id);
    return { recommendation };
  }

  /** Extrai as necessidades do onboarding vinculado e persiste no negócio. */
  @Post(":id/necessidades")
  @HttpCode(200)
  async necessidades(@Param("id") id: string) {
    await usuarioAutenticado();
    const deal = await extractAndSaveNeeds(id);
    return { deal };
  }

  /** Diagnóstico comercial: valor salvo + sugestão + estado de conclusão. */
  @Get(":id/diagnostico")
  async diagnostico(@Param("id") id: string) {
    await usuarioAutenticado();
    return getDealCommercialDiagnosis(id);
  }

  /** Salva um patch parcial do diagnóstico (merge determinístico). */
  @Patch(":id/diagnostico")
  async salvarDiagnostico(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = commercialDiagnosisPatchSchema.parse(body);
    return saveDealCommercialDiagnosis(id, parsed, user.id);
  }

  /** Diagnóstico → Qualificação, só com o diagnóstico 11/11. */
  @Post(":id/concluir-diagnostico")
  @HttpCode(200)
  async concluirDiagnostico(@Param("id") id: string) {
    const user = await usuarioAutenticado();
    return concludeDiagnosis(id, user.id);
  }

  /** Qualificação → Negociação, só com o cliente vinculado qualificado. */
  @Post(":id/concluir-qualificacao")
  @HttpCode(200)
  async concluirQualificacao(@Param("id") id: string) {
    const user = await usuarioAutenticado();
    return concludeQualification(id, user.id);
  }

  /** Converte em cliente de Aquisição Digital; o preço sai do pacote. */
  @Post(":id/converter-aquisicao")
  @HttpCode(200)
  async converterAquisicao(
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await usuarioAutenticado();
    // Mesma resposta da rota Next: mensagem própria + `issues`.
    const parsed = converterAquisicaoSchema.safeParse(body ?? {});
    if (!parsed.success) {
      res.status(400);
      return { error: "Escolha um pacote.", issues: parsed.error.issues };
    }
    const conversion = await convertDealToAcquisition({
      dealId: id,
      sitePackageId: parsed.data.sitePackageId,
      userId: user.id,
    });
    return { conversion };
  }

  /** Inicia o teste grátis; dias/datas/pacote saem do servidor (corpo ignorado). */
  @Post(":id/iniciar-teste")
  @HttpCode(200)
  async iniciarTeste(@Param("id") id: string) {
    const user = await usuarioAutenticado();
    const trial = await startTrialForAcquisitionDeal({
      dealId: id,
      userId: user.id,
    });
    return { trial };
  }

  /** Prévia de CC/remetente para a confirmação — sem SMTP. */
  @Get(":id/email")
  async emailPrevia(
    @Param("id") id: string,
    @Query("recipient") recipientParam?: string,
  ) {
    await usuarioAutenticado();
    const recipient = recipientParam?.trim() ?? "";
    if (!recipient || !z.string().email().safeParse(recipient).success) {
      throw new BadRequestError("Informe um destinatário válido para prévia.");
    }
    return previewDealCommercialEmailDispatch(id, recipient);
  }

  /** Envia o e-mail comercial; `idempotencyKey` protege contra duplo clique. */
  @Post(":id/email")
  @HttpCode(200)
  async enviarEmail(@Param("id") id: string, @Body() body: unknown) {
    const user = await usuarioAutenticado();
    const parsed = emailSchema.parse(body);
    const result = await sendDealCommercialEmail(id, parsed, user.id);
    return { ok: true, duplicate: result.duplicate };
  }
}
