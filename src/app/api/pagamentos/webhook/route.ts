/**
 * POST /api/pagamentos/webhook — notificação do Mercado Pago. NÃO confia no
 * corpo: pega o id do pagamento, RE-BUSCA no MP (com nosso access token) e
 * atualiza o Payment local pelo externalId. Valida a assinatura `x-signature`
 * se MERCADOPAGO_WEBHOOK_SECRET estiver setado. Responde 200 sempre que o
 * processamento roda (o MP reenvia em erro; um 200 rápido evita retries
 * desnecessários) — EXCETO no caso de configuração inválida abaixo, que
 * responde 503 de propósito.
 *
 * Configurar no painel do Mercado Pago apontando para
 * https://leadforgedigital.com.br/api/pagamentos/webhook (eventos: Order +
 * Pagamentos). O painel gera uma "Assinatura secreta" — ela precisa ser
 * copiada pro MERCADOPAGO_WEBHOOK_SECRET do .env pra validação bater.
 *
 * Hotfix PR9D — fail-closed em produção: `MERCADOPAGO_WEBHOOK_SECRET` é
 * tratado como "opcional" fora de produção (dev/preview sem o secret
 * configurado ainda processam a notificação, sem checar assinatura — ver
 * `verifyMercadoPagoWebhook`). Em PRODUÇÃO, com o gateway já configurado
 * (`paymentsConfigured()`), o secret é OBRIGATÓRIO: sem ele, a rota recusa
 * a notificação com 503 ANTES de qualquer chamada ao gateway/settlement,
 * nunca aceitando um payload não-assinado como confirmação financeira.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  gateway,
  paymentsConfigured,
  updatePaymentByExternalId,
  verifyMercadoPagoWebhook,
  mpWebhookSecret,
} from "@backend/lib/pagamentos";
import { settleInvoiceFromApprovedPayment } from "@backend/lib/cobranca";
import { settleSitePackagePurchaseFromApprovedPayment } from "@backend/lib/sitePackages/checkout";
import { logCritical } from "@backend/lib/observability/logger";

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

    // Hotfix PR9D (fail-closed): `verifyMercadoPagoWebhook` fica fail-OPEN
    // quando o secret está vazio (aceita QUALQUER payload sem checar
    // assinatura — validação "opcional" por design, pra não travar quem
    // ainda não configurou). Isso é aceitável em dev/preview, mas em
    // PRODUÇÃO com o gateway já configurado (pagamentos reais entrando)
    // NUNCA pode passar batido — sem o secret, não há como distinguir uma
    // notificação real do MP de um POST forjado por qualquer um. Falha
    // fechado ANTES de qualquer chamada ao gateway/settlement: nunca 200
    // nesse estado de configuração inválida (não é um evento a ignorar,
    // é a integração estar incompleta).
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
        // logCritical não deveria lançar — se lançar mesmo assim, a
        // resposta de erro original não pode ser afetada por isso.
      }
      return NextResponse.json(
        { error: "Webhook mal configurado." },
        { status: 503 },
      );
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
