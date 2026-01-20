import { NextRequest, NextResponse } from "next/server";
import { getEnvFileName } from "@/lib/env";

// Esta é uma rota de API que cria a sessão de checkout do Stripe
// Instale: npm install stripe

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { items, customer, coupon, firstVisitDiscount, total, discount } =
      body;

    // Verificar se o Stripe está configurado
    const secretKey = process.env.STRIPE_SECRET_KEY;
    const envFileName = getEnvFileName();

    if (!secretKey) {
      console.error(
        "STRIPE_SECRET_KEY não encontrada nas variáveis de ambiente",
      );
      return NextResponse.json(
        {
          error:
            "Stripe não configurado. Configure STRIPE_SECRET_KEY nas variáveis de ambiente.",
          message: `Crie o arquivo ${envFileName} com STRIPE_SECRET_KEY. Veja CONFIGURACAO_STRIPE.md para mais informações.`,
        },
        { status: 500 },
      );
    }

    // Validar formato da chave secreta
    if (!secretKey.startsWith("sk_")) {
      console.error(
        "❌ Chave inválida detectada. STRIPE_SECRET_KEY deve começar com 'sk_'",
      );
      console.error(
        "📝 Valor recebido começa com:",
        secretKey.substring(0, 20) + "...",
      );
      console.error("📝 Tamanho da string:", secretKey.length, "caracteres");

      // Verificar se está usando o nome da variável como valor
      if (
        secretKey.includes("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY") ||
        secretKey === "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
      ) {
        return NextResponse.json(
          {
            error: "⚠️ Configuração incorreta",
            message:
              `Você está usando o NOME da variável como VALOR!\n\n` +
              `❌ ERRADO no ${envFileName}:\n` +
              `STRIPE_SECRET_KEY=NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY\n\n` +
              `✅ CORRETO no ${envFileName}:\n` +
              `STRIPE_SECRET_KEY=sk_test_51...sua_chave_secreta_completa...\n\n` +
              `A chave secreta (sk_test_...) deve vir do painel do Stripe: https://dashboard.stripe.com/apikeys`,
            details: {
              received: secretKey.substring(0, 30) + "...",
              expectedFormat: "sk_test_... ou sk_live_...",
              hint: "Copie a chave SECRETA do painel do Stripe, não o nome da variável",
            },
          },
          { status: 500 },
        );
      }

      // Verificar se está usando a chave pública por engano
      if (secretKey.startsWith("pk_")) {
        return NextResponse.json(
          {
            error: "⚠️ Chave pública usada no lugar da secreta",
            message:
              `Você está usando a chave PÚBLICA (pk_) na variável SECRETA!\n\n` +
              `❌ ERRADO no ${envFileName}:\n` +
              `STRIPE_SECRET_KEY=pk_test_51...\n\n` +
              `✅ CORRETO no ${envFileName}:\n` +
              `STRIPE_SECRET_KEY=sk_test_51...\n\n` +
              `STRIPE_SECRET_KEY deve começar com "sk_" (não "pk_")`,
            details: {
              received: secretKey.substring(0, 15) + "...",
              expectedFormat: "sk_test_... (chave SECRETA)",
              hint: "Use a chave SECRETA (Secret key) do painel Stripe, não a Publishable key",
            },
          },
          { status: 500 },
        );
      }

      return NextResponse.json(
        {
          error: "❌ Formato de chave inválido",
          message:
            `STRIPE_SECRET_KEY deve começar com 'sk_test_' (desenvolvimento) ou 'sk_live_' (produção).\n\n` +
            `Valor recebido começa com: ${secretKey.substring(0, 20)}...\n\n` +
            `Verifique o arquivo ${envFileName} e certifique-se de que:\n` +
            `1. A chave começa com "sk_test_" ou "sk_live_"\n` +
            `2. Não há espaços antes ou depois da chave\n` +
            `3. A chave está completa (sem cortes)`,
          details: {
            received: secretKey.substring(0, 30) + "...",
            expectedFormat: "sk_test_... ou sk_live_...",
            length: secretKey.length,
          },
        },
        { status: 500 },
      );
    }

    // Verificar se o pacote stripe está instalado
    let stripe: import("stripe").Stripe;
    try {
      // Importação dinâmica do Stripe
      const { default: Stripe } = await import("stripe");
      stripe = new Stripe(secretKey, {
        apiVersion: "2025-02-24.acacia",
      });
    } catch (importError: unknown) {
      console.error("Erro ao importar Stripe:", importError);
      return NextResponse.json(
        {
          error: "Pacote Stripe não instalado.",
          message: "Execute: npm install stripe",
        },
        { status: 500 },
      );
    }

    // Tipo para item do carrinho
    interface CartItem {
      name: string;
      description?: string;
      price: number;
      quantity: number;
      paymentType?: string;
      installments?: number;
      installmentValue?: number;
    }

    // Preparar itens para o Stripe
    const lineItems = items.map((item: CartItem) => {
      // Para pagamentos parcelados, incluir informação no nome do produto
      let productName = item.name;
      if (
        item.paymentType === "parcelado" &&
        item.installments &&
        item.installmentValue
      ) {
        productName += ` (${item.installments}x de R$ ${item.installmentValue.toLocaleString(
          "pt-BR",
          {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          },
        )})`;
      }

      return {
        price_data: {
          currency: "brl",
          product_data: {
            name: productName,
            description: item.description || "",
          },
          unit_amount: Math.round(item.price * 100), // Stripe usa centavos (valor total)
        },
        quantity: item.quantity,
      };
    });

    // Se houver desconto de primeiro acesso, criar um item de desconto
    if (firstVisitDiscount && discount > 0) {
      const firstVisitDiscountAmount = (total * 0.1) / 1.1; // Calcular o valor original do desconto

      if (firstVisitDiscountAmount > 0) {
        lineItems.push({
          price_data: {
            currency: "brl",
            product_data: {
              name: "Desconto Primeiro Acesso (10%)",
              description: "Desconto automático para primeiro acesso",
            },
            unit_amount: -Math.round(firstVisitDiscountAmount * 100),
          },
          quantity: 1,
        });
      }
    }

    // Verificar se algum item é recorrente (mensal/anual) - apenas para metadata
    // IMPORTANTE: SEMPRE usamos modo "payment" porque não temos price_ids do Stripe configurados
    // Para recorrências reais, seria necessário criar Prices no Stripe e usar price_id
    const hasRecurringItems = items.some(
      (item: CartItem & { type?: string }) =>
        item.paymentType === "mensal" ||
        item.type === "maintenance" ||
        item.type === "hosting" ||
        item.description?.includes("Mensal") ||
        item.description?.includes("Recorrente"),
    );
    const isAnual = items.some(
      (item: CartItem) =>
        item.paymentType === "anual" || item.description?.includes("Anual"),
    );

    // Criar sessão de checkout
    // FORÇAR modo "payment" - NUNCA usar "subscription" sem price_ids válidos do Stripe
    const checkoutMode = "payment" as const; // SEMPRE payment - não usar subscription sem price_ids

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sessionParams: any = {
      payment_method_types: ["card"],
      line_items: lineItems,
      mode: checkoutMode, // FORÇADO como "payment" - subscription requer price_ids do Stripe
      success_url: `${process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"}/servicos/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000"}/servicos/checkout?canceled=true`,
      customer_email: customer.email,
      metadata: {
        customer_name: customer.name,
        customer_phone: customer.phone,
        coupon: coupon || "",
        first_visit_discount: firstVisitDiscount ? "10" : "0",
        total_discount: discount.toString(),
        period: isAnual ? "anual" : hasRecurringItems ? "mensal" : "unico",
      },
    };

    // Adicionar cupom se houver
    if (coupon) {
      try {
        // Tentar aplicar cupom do Stripe
        await stripe.coupons.retrieve(coupon);
        sessionParams.discounts = [{ coupon: coupon }];
        console.log(`Cupom ${coupon} aplicado no Stripe`);
      } catch (error: unknown) {
        const errorMessage =
          error instanceof Error ? error.message : "Erro desconhecido";
        console.warn(
          `Cupom ${coupon} não encontrado no Stripe, aplicando apenas localmente:`,
          errorMessage,
        );
      }
    }

    console.log("Criando sessão de checkout no Stripe...");
    console.log("Parâmetros:", {
      line_items_count: lineItems.length,
      mode: sessionParams.mode,
      checkoutMode: checkoutMode,
      customer_email: customer.email,
      hasRecurringItems: hasRecurringItems,
      isAnual: isAnual,
    });

    // VALIDAÇÃO EXTRA: Garantir que nunca use subscription
    if (sessionParams.mode !== "payment") {
      console.error("ERRO CRÍTICO: Modo não é 'payment'! Forçando correção...");
      sessionParams.mode = "payment";
    }

    const session = await stripe.checkout.sessions.create(sessionParams);

    console.log("Sessão criada:", {
      id: session.id,
      url: session.url ? "URL presente" : "URL ausente",
      status: session.status,
    });

    if (!session.url) {
      console.error(
        "Stripe não retornou URL de checkout. Sessão completa:",
        JSON.stringify(session, null, 2),
      );
      return NextResponse.json(
        {
          error: "Stripe não retornou URL de checkout",
          message:
            "Verifique se as chaves do Stripe estão corretas e se o modo está ativo. Verifique os logs do servidor para mais detalhes.",
        },
        { status: 500 },
      );
    }

    return NextResponse.json({ url: session.url });
  } catch (error: unknown) {
    console.error("Erro ao criar sessão de checkout:", error);

    // Mensagens de erro mais específicas
    let errorMessage = "Erro ao processar pagamento";
    const statusCode = 500;

    if (error instanceof Error) {
      if ("type" in error && error.type === "StripeInvalidRequestError") {
        errorMessage = `Erro na requisição do Stripe: ${error.message}`;
        if (error.message.includes("Invalid API Key")) {
          const envFileName = getEnvFileName();
          errorMessage = `Chave do Stripe inválida. Verifique STRIPE_SECRET_KEY no ${envFileName}`;
        }
      } else {
        errorMessage = error.message;
      }
    }

    return NextResponse.json(
      {
        error: errorMessage,
        details:
          process.env.NODE_ENV === "development" && error instanceof Error
            ? error.stack
            : undefined,
      },
      { status: statusCode },
    );
  }
}
