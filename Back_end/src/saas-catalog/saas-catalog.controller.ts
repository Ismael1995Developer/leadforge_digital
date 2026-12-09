/**
 * Catálogo SaaS no painel. Administrador Master em todas as rotas.
 * O relógio do direito é o do servidor. Leitura (GET) e, desde a 018.3,
 * concessão de pacote e de complemento (POST) — registros simulados, sem
 * cobrança — e, desde a 018.4, leitura e publicação de nova versão da oferta
 * (preço e cotas). Publicar é inerte: não libera nem migra ninguém.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { BadRequestError, NotFoundError } from "@backend/lib/api";
import { ConflictError, TooManyRequestsError } from "@backend/lib/api-errors";
import { z } from "zod";
import { consumeSharedRateLimit } from "@backend/lib/rate-limit-store";
import { resendPaymentConfirmation } from "@backend/lib/saas-billing/mail";
import {
  getReceiptPdfForMaster,
  listReceiptsForOrganization,
} from "@backend/lib/saas-billing/receipt-access";
import { documentDownloadHeaders } from "@backend/lib/tickets/attachment-serving";
import { requireMasterAdmin } from "@backend/lib/auth-guard";
import {
  exemptionBodySchema,
  getExemptionView,
  setExemption,
} from "@backend/lib/saas-catalog/exemption";
import {
  getTrialPolicyView,
  setTrialPolicy,
} from "@backend/lib/saas-catalog/trial-policy-admin";
import {
  getLandingVideoEditor,
  landingVideosBodySchema,
  saveLandingVideos,
} from "@backend/lib/saas-catalog/landing-videos";
import { prisma } from "@backend/lib/prisma";
import { SaasCatalogError } from "@backend/lib/saas-catalog/publication";
import {
  adminAssignPackage,
  adminGrantAddon,
} from "@backend/lib/saas-catalog/admin-grants";
import { ensureInitialOffer } from "@backend/lib/saas-catalog/bootstrap";
import {
  PackageLabelsError,
  loadPackageLabels,
  packageLabelsBodySchema,
  savePackageLabels,
} from "@backend/lib/saas-catalog/package-labels";
import {
  getOfferDraft,
  publishNextOfferVersion,
} from "@backend/lib/saas-catalog/offer-editing";
import {
  compareOfferDraft,
  discardOfferDraft,
  getOfferDraftRecord,
  listOfferVersions,
  publishOfferDraft,
  saveOfferDraft,
} from "@backend/lib/saas-catalog/offer-drafts";
import {
  listOrganizationHistory,
  listOrganizationMembers,
} from "@backend/lib/saas-catalog/admin-org";
import { describeBillingError } from "@backend/lib/saas-billing/self-service";
import {
  listOrganizationBilling,
  refundChargeAsMaster,
} from "@backend/lib/saas-billing/admin-billing";
import {
  decideRefund,
  executeRefund,
  listRefunds,
  requestRefund,
} from "@backend/lib/saas-billing/refunds";
import { getSaasBillingProvider } from "@backend/lib/saas-billing/provider/registry";
import {
  masterChargeRefundSchema,
  masterRefundRequestSchema,
  refundDecisionSchema,
  refundListQuerySchema,
} from "@backend/lib/saas-billing/validation";
import { loadSaasLedger } from "@backend/lib/saas-metrics/ledger";
import { loadSaasMetrics } from "@backend/lib/saas-metrics/load";
import { listOrganizationRisks } from "@backend/lib/saas-risk/repository";
import { listSupportRequestsAdmin } from "@backend/lib/saas-support/admin";
import {
  applyMonitoringAction,
  loadMonitoringAdmin,
} from "@backend/lib/saas-legispro-bridge/monitoring/repository";
import {
  monitoringActionSchema,
  monitoringListSchema,
} from "@backend/lib/saas-legispro-bridge/monitoring/validation";
import { getSaasAdminOverview } from "@backend/lib/saas-catalog/admin-overview";
import {
  getSignupAccess,
  setSignupAccess,
} from "@backend/lib/saas-catalog/signup-access";
import { syncOrganizationDealSafe } from "@backend/lib/saas-crm/sync";
import {
  getOrganizationAdminView,
  listCatalog,
  listOrganizations,
} from "@backend/lib/saas-catalog/repository";
import {
  adminAddonBodySchema,
  adminPackageBodySchema,
  offerDraftBodySchema,
  offerDraftPublishSchema,
  offerPatchBodySchema,
  offerProductKeySchema,
  organizationIdSchema,
  organizationListQuerySchema,
  signupAccessBodySchema,
  trialPolicyBodySchema,
} from "@backend/lib/saas-catalog/validation";

@Controller("api/painel/saas")
export class SaasCatalogController {
  /** Métricas financeiras do SaaS (020.2): MRR, ARR, churn, inadimplência. Só Master. */
  /** Livro REAL (provedor): recebido, estornado, chargebacks e pendências (022.9). */
  @Get("financeiro/cobrancas")
  async financeiroCobrancas() {
    await requireMasterAdmin();
    return loadSaasLedger(prisma);
  }

  @Get("financeiro")
  async financeiro() {
    await requireMasterAdmin();
    return loadSaasMetrics(prisma);
  }

  /** Chamados abertos pelos clientes do SaaS (019.8). Só leitura, só Master. */
  @Get("chamados")
  async chamados() {
    await requireMasterAdmin();
    return { items: await listSupportRequestsAdmin(prisma) };
  }

  /** Risco de cancelamento por organização (021.4). Só leitura, só Master. */
  /** Feature-063: fila e números do monitoramento SIJ do LegisPro. Só Master. */
  @Get("monitoramento-legispro")
  async monitoramentoLegispro(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const parsed = monitoringListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestError("filtro inválido");
    return loadMonitoringAdmin(prisma, parsed.data);
  }

  /**
   * Feature-063: ação da equipe (iniciar, pedir informações, cadastrado no SIJ,
   * ativar, desativado, falha, liberar retroativo, suspender, cancelar). Vai ao
   * LegisPro pela ponte v1 idempotente; `ativar` exige o cadastro já registrado
   * e `confirmacao: true`.
   */
  @Post("monitoramento-legispro/:id/acao")
  @HttpCode(200)
  async monitoramentoLegisproAcao(
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    if (!/^[a-z0-9]{8,40}$/i.test(id))
      throw new BadRequestError("pedido inválido");
    const parsed = monitoringActionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    return applyMonitoringAction(prisma, id, parsed.data, {
      userId: actor.id,
      name: actor.name || actor.email || "Equipe LeadForge",
    });
  }

  @Get("risco")
  async risco() {
    await requireMasterAdmin();
    return { items: await listOrganizationRisks(prisma) };
  }

  /** Visão geral da Gestão SaaS (019.2): só contagens e estado do cadastro. */
  @Get("resumo")
  async resumo() {
    await requireMasterAdmin();
    return getSaasAdminOverview(prisma);
  }

  @Get("catalogo")
  async catalogo() {
    await requireMasterAdmin();
    return listCatalog(prisma);
  }

  @Get("organizacoes")
  async organizacoes(@Query() query: Record<string, unknown>) {
    await requireMasterAdmin();
    const parsed = organizationListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestError("parâmetros inválidos");
    }
    return listOrganizations(prisma, parsed.data);
  }

  @Get("organizacoes/:id")
  async detalhe(@Param("id") id: string) {
    await requireMasterAdmin();
    const parsed = organizationIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new NotFoundError("organização inexistente");
    }
    try {
      return await getOrganizationAdminView(prisma, parsed.data, new Date());
    } catch (error) {
      if (error instanceof SaasCatalogError && error.code === "NOT_FOUND") {
        throw new NotFoundError("organização inexistente");
      }
      throw error;
    }
  }

  /** Membros da organização (nome, e-mail, papel, situação). Só Master. */
  @Get("organizacoes/:id/membros")
  async membros(@Param("id") id: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    return listOrganizationMembers(prisma, organizationId).catch(
      mapCatalogError,
    );
  }

  /**
   * Assinatura, cobranças (status, valor, vencimento, forma de pagamento) e
   * eventos da organização (Feature-033.A7). Só Master; leitura.
   */
  @Get("organizacoes/:id/cobrancas")
  async cobrancas(@Param("id") id: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    return listOrganizationBilling(prisma, organizationId).catch(
      mapBillingError,
    );
  }

  /**
   * Botão "Estornar" (Feature-033.A9): o Master estorna uma cobrança paga da
   * organização, com motivo. Pede, aprova e executa (idempotente).
   */
  @Post("organizacoes/:id/cobrancas/:chargeId/estornar")
  @HttpCode(200)
  async estornarCobranca(
    @Param("id") id: string,
    @Param("chargeId") chargeId: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = masterChargeRefundSchema.safeParse(body);
    if (!parsed.success || !/^[a-zA-Z0-9_-]{8,40}$/.test(chargeId)) {
      throw new BadRequestError("dados inválidos");
    }
    const provider = getSaasBillingProvider();
    if (!provider) throw new NotFoundError("cobrança desligada");
    const result = await refundChargeAsMaster(prisma, {
      organizationId,
      chargeId,
      masterUserId: actor.id,
      provider,
      now: new Date(),
      ...parsed.data,
    }).catch(mapBillingError);
    return { ok: result.outcome === "confirmed", ...result };
  }

  /** Pagamentos e recibos da organização (Feature-060). Só Master; leitura. */
  @Get("organizacoes/:id/recibos")
  async recibos(@Param("id") id: string, @Query("produto") produto?: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const product = receiptProductSchema.safeParse(produto);
    return {
      items: await listReceiptsForOrganization(
        organizationId,
        product.success ? product.data : undefined,
      ),
    };
  }

  /**
   * PDF do recibo de uma cobrança paga da organização (Feature-060). Só Master;
   * a cobrança precisa ser da organização da URL.
   */
  @Get("organizacoes/:id/cobrancas/:chargeId/recibo")
  async reciboPdf(
    @Param("id") id: string,
    @Param("chargeId") chargeId: string,
    @Res() res: Response,
  ) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    if (!CHARGE_ID.test(chargeId))
      throw new NotFoundError("recibo inexistente");
    const file = await getReceiptPdfForMaster(organizationId, chargeId).catch(
      mapBillingError,
    );
    // Bug-026: o Nest em ESM serializa StreamableFile como JSON; envia o buffer.
    res
      .set({
        ...documentDownloadHeaders(file.fileName, file.bytes),
        "Cache-Control": "private, no-store",
      })
      .send(Buffer.from(file.bytes));
  }

  /**
   * Reenvia a confirmação de pagamento (com o PDF) ao titular (Feature-060).
   * Só Master, com motivo; limitado por ator para não virar disparo em massa.
   */
  @Post("organizacoes/:id/cobrancas/:chargeId/reenviar-confirmacao")
  @HttpCode(200)
  async reenviarConfirmacao(
    @Param("id") id: string,
    @Param("chargeId") chargeId: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = resendConfirmationSchema.safeParse(body);
    if (!parsed.success || !CHARGE_ID.test(chargeId)) {
      throw new BadRequestError("dados inválidos");
    }
    const allowed = await consumeSharedRateLimit(
      `saas-resend-confirmation:${actor.id}`,
      10,
      60_000,
    );
    if (!allowed.ok) throw new TooManyRequestsError();
    // A cobrança precisa ser da organização da URL (nunca confiar só no id).
    const owned = await prisma.saasCharge.findFirst({
      where: { id: chargeId, organizationId },
      select: { id: true },
    });
    if (!owned) throw new NotFoundError("cobrança inexistente");
    const result = await resendPaymentConfirmation(prisma, {
      chargeId,
      actorUserId: actor.id,
      reason: parsed.data.reason,
    });
    if (result.outcome === "not_paid") {
      throw new ConflictError("Só há confirmação para pagamento confirmado.");
    }
    if (result.outcome === "not_found") {
      throw new NotFoundError("cobrança inexistente");
    }
    if (result.outcome === "busy") {
      throw new ConflictError("Este reenvio já está em andamento.");
    }
    return { ok: result.outcome === "sent", ...result };
  }

  /** Histórico (concessões e cobrança), do mais novo ao mais antigo. */
  @Get("organizacoes/:id/historico")
  async historico(@Param("id") id: string, @Query("page") page?: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const n = Number(page ?? 1);
    if (!Number.isInteger(n) || n < 1 || n > 500) {
      throw new BadRequestError("parâmetros inválidos");
    }
    return listOrganizationHistory(prisma, organizationId, n).catch(
      mapCatalogError,
    );
  }

  /**
   * Concede ou encerra um pacote (registro simulado, sem cobrança). Idempotente:
   * repetir o mesmo pedido não cria linha nova. Recusa (409) quem já tem
   * assinatura paga em vigor.
   */
  @Post("organizacoes/:id/pacote")
  @HttpCode(200)
  async pacote(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = adminPackageBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await adminAssignPackage({
      organizationId,
      actorId: actor.id,
      ...parsed.data,
    }).catch(mapCatalogError);
    // O CRM "SaaS Gestão" reflete a mudança agora; falha dele nunca desfaz a concessão.
    if (result.created) await syncOrganizationDealSafe(organizationId);
    return { ok: true, created: result.created };
  }

  /** Isenção de cobrança do produto da organização (048.7). Só leitura, só Master. */
  @Get("organizacoes/:id/isencao")
  async isencao(@Param("id") id: string, @Query("produto") produto?: string) {
    await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const key = offerProductKeySchema.safeParse(produto);
    if (!key.success) throw new BadRequestError("produto inválido");
    return getExemptionView(organizationId, key.data).catch(mapCatalogError);
  }

  /**
   * Isenta ou desativa a isenção (048.7): pacote concedido sem cobrança, com
   * motivo, com ou sem prazo. Isentar quem paga encerra a assinatura na hora e
   * cancela a recorrência; se o provedor falhar, nada é gravado. Idempotente.
   */
  @Post("organizacoes/:id/isencao")
  @HttpCode(200)
  async alterarIsencao(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = exemptionBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await setExemption({
      organizationId,
      actorId: actor.id,
      body: parsed.data,
    }).catch(mapCatalogError);
    // O CRM "SaaS Gestão" reflete a mudança agora; falha dele nunca a desfaz.
    if (result.changed) await syncOrganizationDealSafe(organizationId);
    return { ok: true, ...result };
  }

  /**
   * Concede um módulo ou soma cota. A chave de idempotência vem do formulário;
   * o módulo é lido da versão vinculada à organização, nunca do corpo.
   */
  @Post("organizacoes/:id/complemento")
  @HttpCode(200)
  async complemento(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const organizationId = organizationIdOr404(id);
    const parsed = adminAddonBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const { metric, amount, ...rest } = parsed.data;
    const result = await adminGrantAddon({
      organizationId,
      actorId: actor.id,
      ...rest,
      metric: metric ?? null,
      amount: amount ?? null,
    }).catch(mapCatalogError);
    if (result.created) await syncOrganizationDealSafe(organizationId);
    return { ok: true, created: result.created };
  }

  /** Preço e cotas da última versão publicada: o que a tela edita. Só Master. */
  @Get("ofertas/:productKey/atual")
  async ofertaAtual(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return getOfferDraft(key.data).catch(mapCatalogError);
  }

  /**
   * Cria produto, módulos e a versão 1 (sem preço) quando o catálogo ainda não
   * tem nada. Idempotente: com versão publicada, não muda nada. Só Master + 2FA.
   */
  @Post("ofertas/:productKey/inicial")
  @HttpCode(200)
  async criarOfertaInicial(@Param("productKey") productKey: string) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const result = await ensureInitialOffer({
      productKey: key.data,
      actorId: actor.id,
    }).catch(mapCatalogError);
    return { ok: true, ...result };
  }

  /** Nome exibido dos planos (028.1). Só Master. */
  @Get("rotulos-planos")
  async rotulosPlanos() {
    await requireMasterAdmin();
    return { labels: await loadPackageLabels(prisma) };
  }

  /**
   * Renomeia planos (ex.: Basic → Essencial) para TODO o sistema. Só o nome
   * muda: chave interna, snapshot das ofertas e dados gravados ficam como estão.
   * Idempotente; dois planos não podem ter o mesmo nome.
   */
  @Put("rotulos-planos")
  async renomearPlanos(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = packageLabelsBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    try {
      return await savePackageLabels(prisma, parsed.data, actor.id);
    } catch (error) {
      if (error instanceof PackageLabelsError) {
        throw new ConflictError(error.message);
      }
      throw error;
    }
  }

  /** Estado do cadastro Free do produto (019.4). Só leitura, só Master. */
  @Get("ofertas/:productKey/cadastro")
  async cadastro(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return getSignupAccess(prisma, key.data).catch(mapCatalogError);
  }

  /** Política de período de teste do produto (048.3). Só leitura, só Master. */
  @Get("ofertas/:productKey/trial")
  async trial(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return getTrialPolicyView(prisma, key.data).catch(mapCatalogError);
  }

  /**
   * Liga, desliga ou muda os dias do trial (1 a 90, limitado à versão). Vale
   * para cadastros NOVOS: trial em andamento não muda. Idempotente; histórico
   * só de inserção; motivo obrigatório.
   */
  @Post("ofertas/:productKey/trial")
  @HttpCode(200)
  async alterarTrial(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = trialPolicyBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await setTrialPolicy({
      productKey: key.data,
      actorId: actor.id,
      enabled: parsed.data.enabled,
      durationDays: parsed.data.durationDays ?? null,
      reason: parsed.data.reason,
      effectiveFrom: parsed.data.effectiveFrom
        ? new Date(parsed.data.effectiveFrom)
        : null,
    }).catch(mapCatalogError);
    return { ok: true, ...result };
  }

  /** Vídeos da landing do LegisPro. Outro produto não tem este bloco. */
  @Get("ofertas/:productKey/videos")
  async videos(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success || key.data !== "erp_juridico") {
      throw new NotFoundError("produto inexistente");
    }
    const videos = await getLandingVideoEditor(prisma, key.data);
    if (!videos) throw new NotFoundError("produto inexistente");
    return { videos };
  }

  @Put("ofertas/:productKey/videos")
  async salvarVideos(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success || key.data !== "erp_juridico") {
      throw new NotFoundError("produto inexistente");
    }
    const parsed = landingVideosBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestError(
        parsed.error.issues[0]?.message ?? "dados inválidos",
      );
    }
    const videos = await saveLandingVideos(prisma, key.data, parsed.data);
    if (!videos) throw new NotFoundError("produto inexistente");
    return { videos };
  }

  /**
   * Liga ou desliga o cadastro Free (libera a última versão publicada ou
   * retira a liberação). Só afeta cadastros novos; idempotente. A chave
   * `SAAS_PUBLIC_SIGNUP` do servidor continua mandando.
   */
  @Post("ofertas/:productKey/cadastro")
  @HttpCode(200)
  async alterarCadastro(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = signupAccessBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const result = await setSignupAccess({
      productKey: key.data,
      actorId: actor.id,
      action: parsed.data.action,
      reason: parsed.data.reason,
      confirmCommercial: parsed.data.confirmCommercial,
      effectiveFrom: parsed.data.effectiveFrom
        ? new Date(parsed.data.effectiveFrom)
        : null,
    }).catch(mapCatalogError);
    return { ok: true, ...result };
  }

  /**
   * Publica uma NOVA versão da oferta (preço de Plus/Premium e cotas já
   * existentes). A versão antiga e quem a contratou não mudam. Preço sempre
   * `internal_test` (D6). Inerte: liberar e migrar seguem em outro fluxo.
   */
  @Post("ofertas/:productKey/versoes")
  @HttpCode(200)
  async publicarVersao(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = offerPatchBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const { baseVersionId, reason, stage, confirmCommercial, ...patch } =
      parsed.data;
    const published = await publishNextOfferVersion({
      productKey: key.data,
      actorId: actor.id,
      baseVersionId,
      reason,
      stage,
      confirmCommercial,
      patch,
    }).catch(mapCatalogError);
    return { ok: true, ...published };
  }

  /** Pedidos de estorno (022.7). Só Master; leitura. */
  @Get("reembolsos")
  async reembolsos(@Query() query: unknown) {
    await requireMasterAdmin();
    const parsed = refundListQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestError("filtro inválido");
    return { refunds: await listRefunds(prisma, parsed.data) };
  }

  /** O Master abre o pedido em nome do cliente (exceção manual, D4). */
  @Post("reembolsos")
  @HttpCode(200)
  async pedirReembolso(@Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = masterRefundRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const created = await requestRefund(prisma, {
      actor: { kind: "master", userId: actor.id },
      ...parsed.data,
      now: new Date(),
    }).catch(mapBillingError);
    return { ok: true, ...created };
  }

  /** Aprova ou nega. Dentro dos 7 dias do 1º pagamento não se nega (P-1). */
  @Post("reembolsos/:id/decidir")
  @HttpCode(200)
  async decidirReembolso(@Param("id") id: string, @Body() body: unknown) {
    const actor = await requireMasterAdmin();
    const parsed = refundDecisionSchema.safeParse(body);
    if (!parsed.success || !/^[a-zA-Z0-9_-]{8,40}$/.test(id)) {
      throw new BadRequestError("dados inválidos");
    }
    const result = await decideRefund(prisma, {
      requestId: id,
      masterUserId: actor.id,
      ...parsed.data,
      now: new Date(),
    }).catch(mapBillingError);
    return { ok: true, ...result };
  }

  /** Executa no provedor e confirma por releitura. Repetir é seguro. */
  @Post("reembolsos/:id/executar")
  @HttpCode(200)
  async executarReembolso(@Param("id") id: string) {
    const actor = await requireMasterAdmin();
    if (!/^[a-zA-Z0-9_-]{8,40}$/.test(id)) {
      throw new BadRequestError("dados inválidos");
    }
    const provider = getSaasBillingProvider();
    if (!provider) throw new NotFoundError("cobrança desligada");
    const result = await executeRefund(prisma, {
      requestId: id,
      masterUserId: actor.id,
      provider,
      now: new Date(),
    }).catch(mapBillingError);
    return { ok: result.outcome === "confirmed", ...result };
  }

  /** Histórico de versões da oferta, com quem está em cada uma (022.2). */
  @Get("ofertas/:productKey/versoes")
  async historicoVersoes(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    return {
      versions: await listOfferVersions(key.data).catch(mapCatalogError),
    };
  }

  /** Rascunho da próxima versão e a comparação antes → depois (022.2). */
  @Get("ofertas/:productKey/rascunho")
  async rascunho(@Param("productKey") productKey: string) {
    await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const draft = await getOfferDraftRecord(key.data).catch(mapCatalogError);
    const comparison = draft
      ? await compareOfferDraft(key.data).catch(mapCatalogError)
      : null;
    return { draft, comparison };
  }

  /** Salva o rascunho (substitui o anterior). Sem efeito em ninguém. */
  @Put("ofertas/:productKey/rascunho")
  @HttpCode(200)
  async salvarRascunho(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = offerDraftBodySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const { baseVersionId, reason, stage, effectiveFrom, ...patch } =
      parsed.data;
    await saveOfferDraft(key.data, actor.id, {
      baseVersionId,
      patch,
      stage: stage ?? "internal_test",
      effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : null,
      reason,
    }).catch(mapCatalogError);
    return { ok: true };
  }

  @Delete("ofertas/:productKey/rascunho")
  async descartarRascunho(@Param("productKey") productKey: string) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const removed = await discardOfferDraft(key.data, actor.id).catch(
      mapCatalogError,
    );
    return { ok: true, removed };
  }

  /** Publica o rascunho como nova versão (inerte). Preço comercial exige confirmação. */
  @Post("ofertas/:productKey/rascunho/publicar")
  @HttpCode(200)
  async publicarRascunho(
    @Param("productKey") productKey: string,
    @Body() body: unknown,
  ) {
    const actor = await requireMasterAdmin();
    const key = offerProductKeySchema.safeParse(productKey);
    if (!key.success) throw new NotFoundError("produto inexistente");
    const parsed = offerDraftPublishSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestError("dados inválidos");
    const published = await publishOfferDraft(
      key.data,
      actor.id,
      parsed.data.confirmCommercial === true,
    ).catch(mapCatalogError);
    return { ok: true, ...published };
  }
}

/** Id da organização na URL: formato inválido vira 404, sem pista. */
const CHARGE_ID = /^[a-zA-Z0-9_-]{8,40}$/;
const receiptProductSchema = z.enum(["leadforge_flow", "erp_juridico"]);
const resendConfirmationSchema = z
  .object({ reason: z.string().trim().min(10).max(300) })
  .strict();

function organizationIdOr404(id: string): string {
  const parsed = organizationIdSchema.safeParse(id);
  if (!parsed.success) throw new NotFoundError("organização inexistente");
  return parsed.data;
}

/** Erro de regra do catálogo → resposta HTTP; o resto sobe como está. */
function mapBillingError(error: unknown): never {
  const described = describeBillingError(error);
  if (!described) throw error;
  if (described.status === 404) throw new NotFoundError(described.body.error);
  if (described.status === 409) throw new ConflictError(described.body.error);
  throw new BadRequestError(described.body.error);
}

function mapCatalogError(error: unknown): never {
  if (error instanceof SaasCatalogError) {
    if (error.code === "NOT_FOUND") {
      throw new NotFoundError("organização inexistente");
    }
    throw new BadRequestError(error.message);
  }
  throw error;
}
