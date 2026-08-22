/**
 * POST /api/pagamentos/webhook — notificação do Mercado Pago. NÃO confia no
 * corpo: pega o id do pagamento, RE-BUSCA no MP (com nosso access token) e
 * atualiza o Payment local pelo externalId. Valida a assinatura `x-signature`
 * se MERCADOPAGO_WEBHOOK_SECRET estiver setado. Responde 200 sempre (o MP
 * reenvia em erro; um 200 rápido evita retries desnecessários).
 *
 * Configurar no painel do Mercado Pago apontando para
 * https://leadforgedigital.com.br/api/pagamentos/webhook (eventos: Order +
 * Pagamentos). O painel gera uma "Assinatura secreta" — ela precisa ser
 * copiada pro MERCADOPAGO_WEBHOOK_SECRET do .env pra validação bater.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  gateway,
  paymentsConfigured,
  updatePaymentByExternalId,
  verifyMercadoPagoWebhook,
  mpWebhookSecret,
} from "@/lib/pagamentos";
import { settleInvoiceFromApprovedPayment } from "@/lib/cobranca";
import { settleSitePackagePurchaseFromApprovedPayment } from "@/lib/sitePackages/checkout";
import { logCritical } from "@/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Contexto financeiro capturado conforme fica disponível, só pro log
  // técnico do catch abaixo — nunca lido/usado no fluxo normal.
  let dataIdForLog: string | null = null;
  let paymentExternalIdForLog: string | undefined;
  let paymentStatusForLog: string | undefined;
  let invoiceIdForLog: string | undefined;

  try {
    if (!paymentsConfigured()) {
      return NextResponse.json({ ok: true, skipped: "not_configured" });
    }

    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));

    // O MP manda o id ora no query (?data.id=), ora no corpo (data.id / id).
    const dataId =
      searchParams.get("data.id") ||
      searchParams.get("id") ||
      body?.data?.id ||
      body?.id ||
      null;
    dataIdForLog = dataId ? String(dataId) : null;

    // Só nos interessa evento de pedido/pagamento (API Orders manda
    // "type=order"; a API clássica manda "payment" — aceitamos os dois).
    const type = searchParams.get("type") || body?.type || body?.topic;
    if (
      type &&
      !String(type).includes("payment") &&
      !String(type).includes("order")
    ) {
      return NextResponse.json({ ok: true, ignored: type });
    }

    const valid = verifyMercadoPagoWebhook({
      secret: mpWebhookSecret(),
      xSignature: req.headers.get("x-signature"),
      xRequestId: req.headers.get("x-request-id"),
      dataId: dataId ? String(dataId) : null,
    });
    if (!valid) {
      // Diagnóstico (sem expor o segredo) — se ainda der 401 depois do fix do
      // lowercase do data.id, o log mostra se é o segredo trocado (o
      // MERCADOPAGO_WEBHOOK_SECRET do .env tem que ser IGUAL à "Assinatura
      // secreta" cadastrada no painel do MP pra essa URL de webhook).
      console.warn("[pagamentos/webhook] assinatura inválida:", {
        secretConfigurado: Boolean(mpWebhookSecret()),
        temXSignature: Boolean(req.headers.get("x-signature")),
        dataId: dataId ? String(dataId) : null,
        action: body?.action ?? null,
      });
      return NextResponse.json(
        { error: "assinatura inválida" },
        { status: 401 },
      );
    }

    if (dataId) {
      const result = await gateway.getPayment(String(dataId));
      paymentExternalIdForLog = result.externalId || undefined;
      paymentStatusForLog = result.status;
      if (result.externalId) {
        const payment = await updatePaymentByExternalId(
          result.externalId,
          result,
        );
        if (payment?.reference?.startsWith("invoice:")) {
          invoiceIdForLog = payment.reference.slice("invoice:".length);
        }
        // Pagamento aprovado vinculado a uma fatura (reference "invoice:<id>")
        // → dá baixa na fatura e reavalia o bloqueio do cliente. Vinculado a
        // um checkout de pacote público (reference
        // "sitepkgcheckout:<clientId>:<sitePackageId>") → ativa o cliente e
        // registra o serviço contratado (NÃO mexe no CRM — compra confirmada
        // não é lead). Cada função só age na reference que reconhece (ver
        // comentário em cada uma) — nunca as duas ao mesmo tempo.
        if (payment && result.status === "approved") {
          await settleInvoiceFromApprovedPayment(payment, result);
          await settleSitePackagePurchaseFromApprovedPayment(
            payment.reference,
            payment.id,
          );
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch {
    // Regra preservada: nunca devolve 5xx pro MP por erro nosso — logamos e
    // seguimos. O log técnico é o que garante que essa falha não fica
    // invisível só porque deliberadamente não propaga pro provedor externo.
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
      // logCritical não deveria lançar (contrato do logger) — se lançar
      // mesmo assim, a resposta 200 ao MP não pode ser afetada por isso.
    }
    return NextResponse.json({ ok: true });
  }
}
