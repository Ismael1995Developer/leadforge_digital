/**
 * NestJS do domínio pagamentos (Fase 9).
 *
 * Controllers finos sobre `lib/pagamentos` e `lib/cobranca`. Rotas Next em
 * `api/pagamentos/**` foram removidas na Fase 11.
 *
 * Rotas estáticas (`criar`, `webhook`) antes de `:id` para evitar colisão.
 * Todas públicas: o checkout não tem sessão.
 */

import { createHash } from "node:crypto";
import {
  Body,
  Controller,
  Get,
  Headers as HeaderParam,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request as ExpressRequest } from "express";
import { z } from "zod";
import { BadRequestError, getClientIp, NotFoundError } from "@backend/lib/api";
import {
  ConflictError,
  ServiceUnavailableError,
  TooManyRequestsError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import { logCritical, logWarn } from "@backend/lib/observability/logger";
import { prisma } from "@backend/lib/prisma";
import { isMercadoPagoNotFound } from "@backend/lib/pagamentos/mercadopago";
import { toUf } from "@backend/lib/pagamentos/uf";
import {
  forwardMercadoPagoNotification,
  isSaasOnlyTopic,
  type ForwardResult,
} from "@backend/lib/saas-billing/agency-webhook-bridge";
import { mercadoPagoSignatureTs } from "@backend/lib/saas-billing/provider/mercadopago";
import { getSaasBillingProvider } from "@backend/lib/saas-billing/provider/registry";
import { rateLimit } from "@backend/lib/rate-limit";
import {
  resolveInvoiceAllowedMethods,
  resolveInvoiceCheckout,
} from "@backend/lib/cobranca/gate";
import { paymentTypeToMethod } from "@backend/lib/propostas/payment-methods";
import { checkSitePackageCheckoutGate } from "@backend/lib/sitePackages/checkout";
import {
  SERVICE_PAYMENT_SPACE,
  SERVICE_PAYMENT_TENANT,
  checkSaasServiceCheckoutGate,
} from "@backend/lib/saas-billing/service-orders";
import {
  gateway,
  getPaymentById,
  paymentsConfigured,
  recordPayment,
  updatePaymentByExternalId,
  verifyMercadoPagoWebhook,
  mpWebhookSecret,
  type CreatePaymentInput,
} from "@backend/lib/pagamentos";
import { applyGatewayResult } from "@backend/lib/pagamentos/reconciliacao";
import { Public } from "../platform/auth.guard";

/** Adapta os headers do Express para o `getClientIp` (que lê `Request` web). */
function ipDoCliente(req: ExpressRequest): string {
  const headers = new globalThis.Headers();
  for (const [nome, valor] of Object.entries(req.headers)) {
    if (valor === undefined) continue;
    headers.set(nome, Array.isArray(valor) ? valor.join(", ") : valor);
  }
  return getClientIp(new Request("http://nest.local", { headers }));
}

const criarSchema = z.object({
  amount: z.number().positive("Valor inválido").max(1_000_000),
  description: z.string().trim().min(1).max(255),
  token: z.string().trim().max(200).optional(),
  paymentMethodId: z.string().trim().min(1).max(60),
  paymentType: z.enum(["credit_card", "debit_card", "bank_transfer", "ticket"]),
  installments: z.number().int().min(1).max(24).optional(),
  payerEmail: z.string().trim().email("E-mail inválido").max(160),
  payerDocType: z.string().trim().max(10).optional(),
  payerDocNumber: z.string().trim().max(30).optional(),
  payerFirstName: z.string().trim().max(120).optional(),
  payerLastName: z.string().trim().max(120).optional(),
  payerAddress: z
    .object({
      zipCode: z.string().trim().max(20).optional(),
      streetName: z.string().trim().max(200).optional(),
      streetNumber: z.string().trim().max(20).optional(),
      neighborhood: z.string().trim().max(120).optional(),
      city: z.string().trim().max(120).optional(),
      state: z
        .string()
        .trim()
        .max(40)
        .optional()
        .transform((value, ctx) => {
          if (!value) return undefined;
          const uf = toUf(value);
          if (!uf) {
            ctx.addIssue({
              code: "custom",
              message: "Informe a UF com 2 letras.",
            });
            return z.NEVER;
          }
          return uf;
        }),
    })
    .optional(),
  issuerId: z.string().trim().max(40).optional(),
  deviceId: z.string().trim().max(1000).optional().catch(undefined),
  payerPhone: z.string().trim().max(30).optional(),
  reference: z.string().trim().max(120).optional(),
  space: z.string().trim().max(40).optional(),
  chargeToken: z.string().trim().max(200).optional(),
  attemptId: z.string().uuid().optional(),
  website: z.string().max(0).optional().or(z.literal("")),
});

@Public()
@Controller("api/pagamentos")
export class PagamentosController {
  // ── POST /api/pagamentos/criar ──────────────────────────────────────────

  @Post("criar")
  @HttpCode(200)
  async criar(@Body() body: unknown, @Req() req: ExpressRequest) {
    if (!paymentsConfigured()) {
      throw new ServiceUnavailableError("Pagamento indisponível no momento.");
    }

    const rl = rateLimit(`pagamentos:${ipDoCliente(req)}`, 15, 60_000);
    if (!rl.ok) {
      throw new TooManyRequestsError(
        "Muitas tentativas. Aguarde alguns segundos.",
      );
    }

    const parsed = criarSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestError("Dados inválidos.");
    }
    if (parsed.data.website) {
      return { ok: true, status: "pending" };
    }

    const { website, chargeToken, attemptId, ...clientInput } = parsed.data;
    void website;
    const input: CreatePaymentInput = { ...clientInput };

    const invoiceCheckout = await resolveInvoiceCheckout(
      input.reference,
      chargeToken,
    );
    if (!invoiceCheckout.allowed) {
      throw new ConflictError(
        invoiceCheckout.reason ?? "Cobrança indisponível.",
      );
    }
    if (invoiceCheckout.recognized) {
      if (!invoiceCheckout.invoice || !attemptId) {
        throw new BadRequestError("Tentativa de pagamento inválida.");
      }
      const invoice = invoiceCheckout.invoice;
      const allowedMethods = await resolveInvoiceAllowedMethods(invoice.id);
      if (allowedMethods) {
        const method = paymentTypeToMethod(parsed.data.paymentType);
        if (!method || !allowedMethods.includes(method)) {
          throw new BadRequestError(
            "Forma de pagamento não disponível para esta cobrança.",
          );
        }
      }
      input.amount = invoice.amount;
      input.description = invoice.description;
      input.tenantId = invoice.tenantId;
      input.space = invoice.space;
      input.currency = invoice.currency;
      input.idempotencyKey = createHash("sha256")
        .update(`invoice:${invoice.id}:${attemptId}`)
        .digest("hex");
    }

    const packageGate = await checkSitePackageCheckoutGate(input.reference);
    if (!packageGate.allowed) {
      throw new ConflictError(packageGate.reason ?? "Checkout indisponível.");
    }
    if (packageGate.amount !== null) {
      input.amount = packageGate.amount;
      if (!attemptId) {
        throw new BadRequestError("Tentativa de pagamento inválida.");
      }
      input.tenantId = packageGate.tenantId ?? undefined;
      input.space = packageGate.space ?? undefined;
      input.currency = "BRL";
      input.idempotencyKey = createHash("sha256")
        .update(
          `sitepkg:${packageGate.clientId}:${packageGate.sitePackageId}:${attemptId}`,
        )
        .digest("hex");
    }

    // Serviço SaaS de cobrança única (Feature-029.4): valor, descrição e
    // escopo vêm do pedido, nunca do navegador.
    const serviceGate = await checkSaasServiceCheckoutGate(input.reference);
    if (!serviceGate.allowed) {
      throw new ConflictError(serviceGate.reason ?? "Pedido indisponível.");
    }
    if (serviceGate.recognized) {
      if (!attemptId || serviceGate.amount === null) {
        throw new BadRequestError("Tentativa de pagamento inválida.");
      }
      input.amount = serviceGate.amount;
      input.description = serviceGate.description ?? input.description;
      input.tenantId = SERVICE_PAYMENT_TENANT;
      input.space = SERVICE_PAYMENT_SPACE;
      input.currency = "BRL";
      input.idempotencyKey = createHash("sha256")
        .update(`saassvc:${serviceGate.orderId}:${attemptId}`)
        .digest("hex");
    }

    let result;
    try {
      result = await gateway.createPayment(input);
    } catch (gatewayErr) {
      const mp = gatewayErr as {
        status?: number;
        message?: string;
        error?: string;
        cause?: Array<{ description?: string }>;
        errors?: Array<{
          code?: string;
          message?: string;
          details?: string[];
        }>;
      };
      const first = Array.isArray(mp?.errors) ? mp.errors[0] : undefined;
      const detail =
        (Array.isArray(first?.details) && first.details.length
          ? first.details.join("; ")
          : undefined) ||
        first?.message ||
        first?.code ||
        mp?.cause?.[0]?.description ||
        mp?.message ||
        mp?.error ||
        "Falha no gateway.";
      console.error("[pagamentos/criar] erro do Mercado Pago:", {
        status: mp?.status,
        code: first?.code,
      });
      // Erro do provedor COM corpo (validação/negócio) → 422; sem → 502.
      // BadRequestError (400) é o mais próximo na classe mapeada, mas aqui
      // precisamos do status exato. O HttpErrorFilter trata qualquer classe
      // conhecida. Status 4xx → BadRequestError; infra → throw direto para
      // que o filtro devolva 500/502.
      if (first) {
        throw new BadRequestError(
          `Não foi possível processar o pagamento. ${detail}`,
        );
      }
      throw new ServiceUnavailableError(
        `Não foi possível processar o pagamento. ${detail}`,
      );
    }

    let saved;
    try {
      saved = await recordPayment(input, result);
    } catch (recordErr) {
      try {
        await logCritical({
          scope: "pagamentos",
          action: "gateway-payment",
          message: `Pagamento criado no Mercado Pago (${result.externalId}), mas a gravação local falhou.`,
          metadata: {
            externalPaymentId: result.externalId,
            reference: input.reference,
            statusGateway: result.status,
          },
        });
      } catch {
        // logCritical não deveria lançar.
      }
      throw recordErr;
    }

    return {
      ok: true,
      id: saved.id,
      externalId: result.externalId,
      status: result.status,
      statusDetail: result.statusDetail,
      method: result.method,
      pix: result.pix ?? null,
      boleto: result.boleto ?? null,
      threeDs: result.threeDs ?? null,
    };
  }

  // ── POST /api/pagamentos/webhook ────────────────────────────────────────

  @Post("webhook")
  @HttpCode(200)
  async webhook(
    @Body() body: Record<string, unknown>,
    @Query("data.id") queryDataId?: string,
    @Query("id") queryId?: string,
    @Query("type") queryType?: string,
    @HeaderParam("x-signature") xSignature?: string,
    @HeaderParam("x-request-id") xRequestId?: string,
  ) {
    let dataIdForLog: string | null = null;
    let paymentExternalIdForLog: string | undefined;
    let paymentStatusForLog: string | undefined;
    let invoiceIdForLog: string | undefined;

    try {
      if (!paymentsConfigured()) {
        return { ok: true, skipped: "not_configured" };
      }

      if (process.env.NODE_ENV === "production" && !mpWebhookSecret()) {
        console.error(
          "[pagamentos/webhook] MERCADOPAGO_WEBHOOK_SECRET ausente em produção com pagamentos configurados — recusando a notificação (fail-closed).",
        );
        try {
          await logCritical({
            scope: "pagamentos",
            action: "mercadopago-webhook-misconfigured",
            message:
              "Webhook do Mercado Pago recebido em produção sem MERCADOPAGO_WEBHOOK_SECRET configurado — recusado (fail-closed), nenhuma reconsulta ao gateway foi feita.",
          });
        } catch {
          // logCritical não deveria lançar.
        }
        throw new ServiceUnavailableError("Webhook mal configurado.");
      }

      const bodyData =
        body?.data && typeof body.data === "object"
          ? (body.data as Record<string, unknown>)?.id
          : undefined;
      const dataId = queryDataId || queryId || bodyData || body?.id || null;
      dataIdForLog = dataId ? String(dataId) : null;

      const type =
        queryType ||
        (body as Record<string, unknown>)?.type ||
        (body as Record<string, unknown>)?.topic;
      if (
        type &&
        !String(type).includes("payment") &&
        !String(type).includes("order") &&
        !isSaasOnlyTopic(String(type))
      ) {
        return { ok: true, ignored: type };
      }

      const valid = verifyMercadoPagoWebhook({
        secret: mpWebhookSecret(),
        xSignature: xSignature ?? null,
        xRequestId: xRequestId ?? null,
        dataId: dataId ? String(dataId) : null,
      });
      if (!valid) {
        console.warn("[pagamentos/webhook] assinatura inválida:", {
          secretConfigurado: Boolean(mpWebhookSecret()),
          temXSignature: Boolean(xSignature),
          dataId: dataId ? String(dataId) : null,
          action: (body as Record<string, unknown>)?.action ?? null,
        });
        throw new UnauthorizedError("assinatura inválida");
      }

      // Bug-030: SaaS e agência dividem a aplicação do Mercado Pago, e o
      // painel só tem esta URL. Antes de procurar uma order da agência, a
      // notificação do SaaS (Pix/débito `lf[pd]_`, assinatura recorrente,
      // contestação) vai para a mesma lógica de /api/saas/webhooks/mercadopago.
      if (dataId && type && !String(type).includes("order")) {
        const routed = await this.repassarAoSaas({
          type: String(type),
          dataId: String(dataId),
          body,
          xSignature,
        });
        if (routed === "saas") return { ok: true };
        if (isSaasOnlyTopic(String(type))) {
          // Tópico que só existe no SaaS, mas sem cobrança nossa: não é order.
          await this.avisarNaoReconhecida(String(type), dataIdForLog);
          return { ok: true };
        }
      }

      if (dataId) {
        const result = await gateway.getPayment(String(dataId));
        paymentExternalIdForLog = result.externalId || undefined;
        paymentStatusForLog = result.status;
        if (result.externalId) {
          const payment = await applyGatewayResult(result.externalId, result);
          if (payment?.reference?.startsWith("invoice:")) {
            invoiceIdForLog = payment.reference.slice("invoice:".length);
          }
        }
      }

      return { ok: true };
    } catch (err) {
      // Se já é um erro de negócio mapeado, propaga.
      if (
        err instanceof BadRequestError ||
        err instanceof UnauthorizedError ||
        err instanceof ServiceUnavailableError
      ) {
        throw err;
      }
      // Bug-030: nem order da agência nem cobrança do SaaS. Não é falha
      // técnica: aviso com o id e o tipo, sem CRITICAL e sem dado pessoal.
      if (isMercadoPagoNotFound(err)) {
        const tipo =
          queryType ||
          (body as Record<string, unknown>)?.type ||
          (body as Record<string, unknown>)?.topic;
        await this.avisarNaoReconhecida(String(tipo ?? ""), dataIdForLog);
        return { ok: true };
      }
      // Regra preservada: nunca devolve 5xx pro MP por erro nosso.
      console.error("[pagamentos/webhook] falha no processamento", {
        dataId: dataIdForLog,
        paymentExternalId: paymentExternalIdForLog,
      });
      try {
        await logCritical({
          scope: "pagamentos",
          action: "mercadopago-webhook",
          message: "Falha ao processar reconsulta autenticada do Mercado Pago.",
          metadata: {
            paymentIdExterno: paymentExternalIdForLog,
            invoiceId: invoiceIdForLog,
            statusPagamento: paymentStatusForLog,
            dataId: dataIdForLog,
          },
        });
      } catch {
        // logCritical não deveria lançar.
      }
      return { ok: true };
    }
  }

  /**
   * Bug-030: entrega a notificação já autenticada à cobrança SaaS quando ela
   * é do SaaS. "saas" = gravada e processada (ou já recebida antes);
   * "not_saas" = segue o fluxo da agência. Sem como classificar (MP fora) ou
   * falha ao processar a do SaaS: 503, para o MP tentar de novo.
   */
  private async repassarAoSaas(input: {
    type: string;
    dataId: string;
    body: Record<string, unknown>;
    xSignature?: string;
  }): Promise<"saas" | "not_saas"> {
    const provider = getSaasBillingProvider();
    if (!provider) return "not_saas";
    const now = new Date();
    const signature = mercadoPagoSignatureTs(input.xSignature) ?? {
      ts: String(Math.floor(now.getTime() / 1000)),
      at: now,
    };
    let routed: ForwardResult;
    try {
      routed = await forwardMercadoPagoNotification(prisma, {
        provider,
        type: input.type,
        dataId: input.dataId,
        body: input.body,
        rawBody: JSON.stringify(input.body ?? {}),
        signature,
        now,
      });
    } catch (err) {
      await logWarn({
        scope: "pagamentos",
        action: "mercadopago-webhook-saas-indisponivel",
        message:
          "Não foi possível consultar o Mercado Pago para saber se a notificação é do SaaS; o MP vai tentar de novo.",
        error: err,
        metadata: { type: input.type, dataId: input.dataId },
      });
      throw new ServiceUnavailableError("Tente novamente.");
    }
    if (routed.kind === "not_saas") return "not_saas";
    if (!routed.ok) {
      await logWarn({
        scope: "pagamentos",
        action: "mercadopago-webhook-saas-falhou",
        message:
          "Notificação do SaaS recebida pela rota da agência e não processada; o MP vai tentar de novo.",
        metadata: { type: input.type, dataId: input.dataId },
      });
      throw new ServiceUnavailableError("Tente novamente.");
    }
    return "saas";
  }

  /** Nem order da agência nem cobrança do SaaS: aviso, nunca CRITICAL. */
  private async avisarNaoReconhecida(
    type: string,
    dataId: string | null,
  ): Promise<void> {
    console.warn("[pagamentos/webhook] notificação sem order nem cobrança", {
      type,
      dataId,
    });
    await logWarn({
      scope: "pagamentos",
      action: "mercadopago-webhook-nao-reconhecida",
      message:
        "Notificação do Mercado Pago sem order da agência nem cobrança do SaaS.",
      metadata: { type: type.slice(0, 60), dataId },
    });
  }

  // ── GET /api/pagamentos/:id ─────────────────────────────────────────────

  @Get(":id")
  async ler(@Param("id") id: string) {
    const payment = await getPaymentById(id);
    if (!payment) {
      throw new NotFoundError("Pagamento não encontrado.");
    }
    const paymentView = {
      id: payment.id,
      externalId: payment.externalId,
      status: payment.status,
      statusDetail: payment.statusDetail,
      amount: payment.amount,
      method: payment.method,
      description: payment.description,
      createdAt: payment.createdAt,
    };

    const settlementMayNeedRetry =
      payment.status === "approved" &&
      (payment.reference?.startsWith("invoice:") ||
        payment.reference?.startsWith("sitepkgcheckout:") ||
        payment.reference?.startsWith("saassvc:"));
    if (
      (payment.status === "pending" || settlementMayNeedRetry) &&
      payment.externalId
    ) {
      try {
        const fresh = await gateway.getPayment(payment.externalId);
        await applyGatewayResult(payment.externalId, fresh);
        return {
          payment: {
            ...paymentView,
            status: fresh.status,
            statusDetail: fresh.statusDetail,
            method: fresh.method ?? payment.method,
          },
          pix: fresh.pix ?? null,
          boleto: fresh.boleto ?? null,
          threeDs: fresh.threeDs ?? null,
        };
      } catch {
        console.error("[pagamentos/:id] falha ao re-consultar MP", {
          paymentId: payment.id,
        });
      }
    }

    return { payment: paymentView };
  }

  // ── POST /api/pagamentos/:id/cancelar ───────────────────────────────────

  @Post(":id/cancelar")
  @HttpCode(200)
  async cancelar(@Param("id") id: string) {
    const payment = await getPaymentById(id);
    if (!payment) throw new NotFoundError("Pagamento não encontrado.");
    if (payment.status !== "pending") {
      throw new BadRequestError(
        "Só é possível cancelar um pagamento pendente.",
      );
    }
    if (!payment.externalId) {
      throw new BadRequestError("Pagamento sem referência no provedor.");
    }

    const result = await gateway.cancelPayment(payment.externalId);
    await updatePaymentByExternalId(payment.externalId, result);

    return {
      payment: {
        ...payment,
        status: result.status,
        statusDetail: result.statusDetail,
      },
    };
  }
}
