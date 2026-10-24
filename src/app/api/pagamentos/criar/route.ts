/**
 * POST /api/pagamentos/criar — cria um pagamento no Mercado Pago a partir do
 * payload do Payment Brick (cartão tokenizado ou Pix) e registra um Payment.
 * Público (o checkout é público), com honeypot + rate-limit por IP.
 *
 * Sem MERCADOPAGO_ACCESS_TOKEN configurado, responde 503 (gateway desligado).
 */

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { logCritical } from "@backend/lib/observability/logger";
import { rateLimit } from "@backend/lib/rate-limit";
import {
  resolveInvoiceAllowedMethods,
  resolveInvoiceCheckout,
} from "@backend/lib/cobranca/gate";
import { paymentTypeToMethod } from "@backend/lib/propostas/payment-methods";
import { checkSitePackageCheckoutGate } from "@backend/lib/sitePackages/checkout";
import {
  gateway,
  paymentsConfigured,
  recordPayment,
  type CreatePaymentInput,
} from "@backend/lib/pagamentos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  amount: z.number().positive("Valor inválido").max(1_000_000),
  description: z.string().trim().min(1).max(255),
  token: z.string().trim().max(200).optional(),
  paymentMethodId: z.string().trim().min(1).max(60),
  paymentType: z.enum(["credit_card", "debit_card", "bank_transfer", "ticket"]),
  installments: z.number().int().min(1).max(24).optional(),
  payerEmail: z.string().trim().email("E-mail inválido").max(160),
  payerDocType: z.string().trim().max(10).optional(),
  payerDocNumber: z.string().trim().max(30).optional(),
  // Nome + endereço do pagador — obrigatórios pro boleto (ver gateway).
  payerFirstName: z.string().trim().max(120).optional(),
  payerLastName: z.string().trim().max(120).optional(),
  payerAddress: z
    .object({
      zipCode: z.string().trim().max(20).optional(),
      streetName: z.string().trim().max(200).optional(),
      streetNumber: z.string().trim().max(20).optional(),
      neighborhood: z.string().trim().max(120).optional(),
      city: z.string().trim().max(120).optional(),
      state: z.string().trim().max(40).optional(),
    })
    .optional(),
  issuerId: z.string().trim().max(40).optional(),
  // Device fingerprint do MP (window.MP_DEVICE_SESSION_ID). O valor REAL tem
  // ~231 chars ("armor.<hash>.<hash>") — o max(200) anterior rejeitava TODO
  // pagamento em produção com 400 "Dados inválidos" (só passava nos testes
  // locais porque eu usava um device id falso curto). Limite generoso +
  // `.catch(undefined)`: um device id estranho/gigante NUNCA deve derrubar um
  // pagamento — é só um sinal antifraude opcional, melhor descartar que barrar.
  deviceId: z.string().trim().max(1000).optional().catch(undefined),
  payerPhone: z.string().trim().max(30).optional(),
  reference: z.string().trim().max(120).optional(),
  space: z.string().trim().max(40).optional(),
  chargeToken: z.string().trim().max(200).optional(),
  attemptId: z.string().uuid().optional(),
  // honeypot — se vier preenchido, descarta silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
});

export async function POST(req: NextRequest) {
  try {
    if (!paymentsConfigured()) {
      return NextResponse.json(
        { error: "Pagamento indisponível no momento." },
        { status: 503 },
      );
    }

    const rl = rateLimit(`pagamentos:${getClientIp(req)}`, 15, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns segundos." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    if (parsed.data.website) {
      return NextResponse.json({ ok: true, status: "pending" });
    }

    const { website, chargeToken, attemptId, ...clientInput } = parsed.data;
    void website;
    const input: CreatePaymentInput = { ...clientInput };

    // Invoice: o token do link público é a credencial e o banco é a única
    // fonte de verdade para valor, descrição, tenant, espaço e moeda.
    const invoiceCheckout = await resolveInvoiceCheckout(
      input.reference,
      chargeToken,
    );
    if (!invoiceCheckout.allowed) {
      return NextResponse.json(
        { error: invoiceCheckout.reason ?? "Cobrança indisponível." },
        { status: 409 },
      );
    }
    if (invoiceCheckout.recognized) {
      if (!invoiceCheckout.invoice || !attemptId) {
        return NextResponse.json(
          { error: "Tentativa de pagamento inválida." },
          { status: 400 },
        );
      }
      const invoice = invoiceCheckout.invoice;
      // Método de pagamento: só o que a proposta aceita habilita; Pix com
      // desconto só quita no Pix (D6). O valor cobrado é sempre o da Invoice.
      const allowedMethods = await resolveInvoiceAllowedMethods(invoice.id);
      if (allowedMethods) {
        const method = paymentTypeToMethod(parsed.data.paymentType);
        if (!method || !allowedMethods.includes(method)) {
          return NextResponse.json(
            { error: "Forma de pagamento não disponível para esta cobrança." },
            { status: 400 },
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

    // Checkout de pacote público (Combos Site, reference
    // "sitepkgcheckout:<clientId>:<sitePackageId>") — o valor cobrado é
    // SEMPRE o resolvido aqui no banco (SitePackage → Combo), nunca o
    // `amount` que o frontend mandou (evita manipulação via DevTools/API).
    // Referência de outro formato não é afetada (allowed=true, amount=null).
    const packageGate = await checkSitePackageCheckoutGate(input.reference);
    if (!packageGate.allowed) {
      return NextResponse.json(
        { error: packageGate.reason ?? "Checkout indisponível." },
        { status: 409 },
      );
    }
    if (packageGate.amount !== null) {
      input.amount = packageGate.amount;
      // Escopo, moeda e chave de idempotência são do SERVIDOR (PR 4E.1): o
      // `space`/tenant do corpo não é autoridade (gravaria o Payment no
      // espaço errado) e uma chave aleatória por requisição duplicava a
      // cobrança em clique duplo. A tentativa é a do navegador (`attemptId`,
      // um UUID por montagem do Brick): mesma tentativa = mesmo pedido.
      if (!attemptId) {
        return NextResponse.json(
          { error: "Tentativa de pagamento inválida." },
          { status: 400 },
        );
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

    let result;
    try {
      result = await gateway.createPayment(input);
    } catch (gatewayErr) {
      // Erro vindo do Mercado Pago (credencial, validação, recusa). Surface a
      // mensagem/status do provedor em vez de um 500 genérico — ajuda a
      // diagnosticar e dá um retorno útil ao checkout.
      //
      // GOTCHA: o SDK do MP (restClient) faz `throw await response.json()` — ou
      // seja, o erro lançado É o corpo JSON da API Orders:
      //   { errors: [{ code, message, details: [...] }] }
      // (sem `.status`). O código antigo lia `mp.cause[0].description` (shape da
      // API clássica), que nunca casa com Orders → sempre caía no genérico
      // "Falha no gateway", escondendo o motivo real (ex.: invalid_users_involved,
      // documento inválido, etc.). Agora lê `mp.errors[0]` de verdade.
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
      // Erro do provedor COM corpo de erro (validação/negócio) é 4xx → devolve
      // 422 pra o front receber o JSON com o motivo, em vez de o proxy trocar um
      // 5xx por uma página HTML (o que quebrava o `res.json()` com "Unexpected
      // token '<'"). Só falha de infra/rede (sem `errors`) fica 502.
      const status =
        mp?.status && mp.status >= 400 && mp.status < 500
          ? mp.status
          : first
            ? 422
            : 502;
      return NextResponse.json(
        { error: "Não foi possível processar o pagamento.", detail },
        { status },
      );
    }

    let saved;
    try {
      saved = await recordPayment(input, result);
    } catch (recordErr) {
      // CRITICAL: o pagamento JÁ foi criado no Mercado Pago (linha acima) —
      // existe um pedido real no gateway — mas a gravação local do Payment
      // falhou. Sem este log, essa inconsistência fica indistinguível de
      // qualquer outro erro genérico da rota (o catch externo/handleApiError
      // abaixo continua tratando a resposta HTTP exatamente como hoje — este
      // log só acontece ANTES de repropagar o mesmo erro).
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
        // logCritical não deveria lançar — se lançar, não pode interferir no
        // fluxo de erro original.
      }
      throw recordErr;
    }

    return NextResponse.json({
      ok: true,
      id: saved.id,
      externalId: result.externalId,
      status: result.status,
      statusDetail: result.statusDetail,
      method: result.method,
      pix: result.pix ?? null,
      boleto: result.boleto ?? null,
      threeDs: result.threeDs ?? null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
