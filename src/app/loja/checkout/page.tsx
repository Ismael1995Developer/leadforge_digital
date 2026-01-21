"use client";

import { useState, useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import {
  validateCoupon,
  applyCouponDiscount,
  applyFirstVisitDiscount,
  isFirstVisit,
  type Coupon,
} from "@/lib/coupons";
import { CreditCard, X, Tag, Gift, Loader2, ShoppingCart } from "lucide-react";

// Stripe será carregado dinamicamente

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Stripe?: any;
  }
}

interface CartItem {
  id: string;
  name: string;
  description: string;
  price: number;
  quantity: number;
  type: "service" | "hosting" | "maintenance" | "custom";
  paymentType?: "parcelado" | "avista" | "mensal" | "anual";
  installments?: number; // Número de parcelas
  installmentValue?: number; // Valor de cada parcela
}

export default function CheckoutPage() {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponSuccess, setCouponSuccess] = useState(false);
  const [isFirstVisitDiscount, setIsFirstVisitDiscount] = useState(false);
  const [loading, setLoading] = useState(false);
  const [customerData, setCustomerData] = useState({
    name: "",
    email: "",
    phone: "",
  });

  // Carregar carrinho do localStorage ou query params
  useEffect(() => {
    // Verificar se há produto WooCommerce na URL
    const params = new URLSearchParams(window.location.search);
    const productId = params.get("product_id");
    const variationId = params.get("variation_id");

    if (productId) {
      // Buscar produto WooCommerce via API
      fetch(`/api/woocommerce/products/${productId}`)
        .then((res) => res.json())
        .then((product) => {
          if (product && !product.error) {
            const price = parseFloat(product.sale_price || product.price);
            const regularPrice = product.regular_price
              ? parseFloat(product.regular_price)
              : undefined;
            const cartItem: CartItem & {
              regularPrice?: number;
              image?: string;
            } = {
              id: `wc-${product.id}${variationId ? `-${variationId}` : ""}`,
              name: product.name,
              description: product.short_description || "",
              price: price,
              regularPrice:
                regularPrice && regularPrice > price ? regularPrice : undefined,
              image: product.images?.[0]?.src || "",
              quantity: 1,
              type: "custom",
            };
            setCart([cartItem]);
            localStorage.setItem("checkoutCart", JSON.stringify([cartItem]));
            // Salvar dados do produto WooCommerce para checkout
            localStorage.setItem(
              "woocommerce_checkout_data",
              JSON.stringify({
                productId: product.id,
                variationId: variationId ? parseInt(variationId) : null,
              }),
            );
          }
        })
        .catch((error) => {
          console.error("Erro ao buscar produto WooCommerce:", error);
        });
      return;
    }

    // Verificar se há dados na URL (vindo de outra página)
    const item = params.get("item");
    const price = params.get("price");
    const name = params.get("name");
    const period = params.get("period");

    if (item && price && name) {
      // Extrair apenas números e converter para float
      const priceValue = parseFloat(
        price.replace(/[^\d,]/g, "").replace(",", "."),
      );

      const paymentType = params.get("paymentType") as
        | "parcelado"
        | "avista"
        | "mensal"
        | "anual"
        | null;
      const installments = params.get("installments")
        ? parseInt(params.get("installments")!)
        : undefined;

      // Se for anual, o priceValue já vem como total anual
      // Se for mensal, usar o valor mensal
      const description = params.get("description") || "";

      let itemDescription = description;
      let itemName = decodeURIComponent(name);
      const finalPrice = priceValue;
      let installmentValue: number | undefined;

      // Validar e converter period para o tipo correto
      const validPeriod =
        period && ["anual", "mensal", "parcelado", "avista"].includes(period)
          ? (period as "anual" | "mensal" | "parcelado" | "avista")
          : undefined;

      if (period === "anual") {
        itemDescription = `${description} - Pagamento Anual (12 meses - Economia de 10%)`;
        itemName += " (Anual)";
      } else if (period === "mensal") {
        itemDescription = `${description} - Pagamento Mensal Recorrente`;
        itemName += " (Mensal)";
      } else if (paymentType === "parcelado" && installments) {
        // Para parcelado, o priceValue é o valor à vista (total)
        // Calcular valor da parcela dividindo o total pelo número de parcelas
        installmentValue = Math.round((priceValue / installments) * 100) / 100; // Arredondar para 2 casas decimais
        itemDescription = `${description} - ${installments}x de R$ ${installmentValue.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        itemName += ` (${installments}x)`;
        // O valor final continua sendo o valor à vista (total), que será cobrado no Stripe
        // O parcelamento será feito pelo cartão do cliente
      } else if (paymentType === "avista") {
        itemDescription = `${description} - Pagamento à Vista`;
        itemName += " (À Vista)";
      }

      const cartItem: CartItem = {
        id: item,
        name: itemName,
        description: itemDescription,
        price: finalPrice,
        quantity: 1,
        type: (params.get("type") as CartItem["type"]) || "service",
        paymentType: paymentType || validPeriod,
        installments: installments,
        installmentValue: installmentValue,
      };

      setCart([cartItem]);

      // Salvar no localStorage também
      localStorage.setItem("checkoutCart", JSON.stringify([cartItem]));
    } else {
      // Carregar do localStorage
      const savedCart = localStorage.getItem("checkoutCart");
      if (savedCart) {
        try {
          setCart(JSON.parse(savedCart));
        } catch (e) {
          console.error("Erro ao carregar carrinho:", e);
        }
      }
    }

    // Verificar primeiro acesso
    if (isFirstVisit()) {
      setIsFirstVisitDiscount(true);
    }
  }, []);

  // Calcular totais
  const subtotal = cart.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );

  // Aplicar desconto de primeiro acesso se aplicável
  const firstVisitResult = isFirstVisitDiscount
    ? applyFirstVisitDiscount(subtotal)
    : { discount: 0, finalValue: subtotal };

  // Aplicar cupom se existir
  const couponResult = appliedCoupon
    ? applyCouponDiscount(firstVisitResult.finalValue, appliedCoupon)
    : { discount: 0, finalValue: firstVisitResult.finalValue };

  const totalDiscount = firstVisitResult.discount + couponResult.discount;
  const total = couponResult.finalValue;

  // Aplicar cupom
  const handleApplyCoupon = () => {
    setCouponError("");
    setCouponSuccess(false);

    if (!couponCode.trim()) {
      setCouponError("Digite um código de cupom");
      return;
    }

    const validation = validateCoupon(couponCode);

    if (!validation.valid || !validation.coupon) {
      setCouponError(validation.error || "Cupom inválido");
      return;
    }

    setAppliedCoupon(validation.coupon);
    setCouponSuccess(true);
    setCouponCode("");
  };

  // Remover cupom
  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponSuccess(false);
    setCouponError("");
  };

  // Processar pagamento
  const handleCheckout = async () => {
    if (!customerData.name || !customerData.email || !customerData.phone) {
      alert("Por favor, preencha todos os dados do cliente");
      return;
    }

    if (cart.length === 0) {
      alert("Seu carrinho está vazio");
      return;
    }

    setLoading(true);

    try {
      // Verificar se há produtos WooCommerce no carrinho
      const hasWooCommerceProducts = cart.some((item) =>
        item.id.toString().startsWith("wc-"),
      );

      if (hasWooCommerceProducts) {
        // Processar checkout via WooCommerce
        const woocommerceData = localStorage.getItem(
          "woocommerce_checkout_data",
        );
        const checkoutData = woocommerceData
          ? JSON.parse(woocommerceData)
          : null;

        const response = await fetch("/api/woocommerce/checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: cart,
            customer: customerData,
            coupon: appliedCoupon?.code,
            checkoutData: checkoutData,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            errorData.error || "Erro ao processar checkout no WooCommerce",
          );
        }

        const data = await response.json();

        if (data.error) {
          throw new Error(data.error);
        }

        // Redirecionar para checkout do WooCommerce ou página de sucesso
        if (data.checkout_url) {
          window.location.href = data.checkout_url;
        } else {
          window.location.href = "/loja/checkout/success";
        }
      } else {
        // Processar checkout via Stripe (código existente)
        const response = await fetch("/api/checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            items: cart,
            customer: customerData,
            coupon: appliedCoupon?.code,
            firstVisitDiscount: isFirstVisitDiscount,
            total: total,
            discount: totalDiscount,
          }),
        });

        // Verificar se a resposta foi bem-sucedida
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            errorData.error ||
              `Erro HTTP: ${response.status} ${response.statusText}`,
          );
        }

        const data = await response.json();

        // Verificar se há erro na resposta
        if (data.error) {
          throw new Error(data.error);
        }

        // Verificar se a URL foi retornada
        if (data.url) {
          // Redirecionar para Stripe Checkout
          window.location.href = data.url;
        } else {
          // Log detalhado para debug
          console.error("Resposta da API sem URL:", data);
          throw new Error(
            data.message ||
              "A API não retornou a URL de checkout. Verifique se o Stripe está configurado corretamente.",
          );
        }
      }
    } catch (error: unknown) {
      console.error("Erro completo no checkout:", error);
      if (error instanceof Error) {
        console.error("Stack trace:", error.stack);
      }

      // Mensagem de erro mais detalhada e útil
      let errorMessage = "Erro ao processar pagamento. Tente novamente.";
      let showDetails = false;

      if (error instanceof Error && error.message) {
        if (error.message.includes("Stripe não configurado")) {
          errorMessage =
            "⚠️ Stripe não está configurado.\n\nConfigure as variáveis de ambiente (.env em desenvolvimento ou .env em Docker/produção) com:\n- STRIPE_SECRET_KEY\n- NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY\n\nVeja CONFIGURACAO_STRIPE.md para mais informações.";
          showDetails = true;
        } else if (error.message.includes("Pacote Stripe não instalado")) {
          errorMessage =
            "⚠️ Pacote Stripe não instalado.\n\nExecute: npm install stripe";
          showDetails = true;
        } else if (error.message.includes("Invalid API Key")) {
          errorMessage =
            "⚠️ Chave do Stripe inválida.\n\nVerifique se as chaves no arquivo de variáveis de ambiente (.env.local ou .env) estão corretas e completas.";
          showDetails = true;
        } else if (error.message.includes("A API não retornou")) {
          errorMessage = `⚠️ ${error.message}\n\nVerifique:\n1. Se o Stripe está instalado (npm install stripe)\n2. Se as variáveis de ambiente estão configuradas\n3. Os logs do servidor para mais detalhes`;
          showDetails = true;
        } else {
          errorMessage = error.message;
        }
      }

      // Mostrar alerta com mais informações em desenvolvimento
      if (showDetails || process.env.NODE_ENV === "development") {
        alert(errorMessage);
      } else {
        alert(
          "Erro ao processar pagamento. Por favor, tente novamente ou entre em contato.",
        );
      }

      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen">
      <HeaderLoja />
      <main>
        <Section className="pt-32 pb-16">
          <Container>
            <div className="max-w-6xl mx-auto">
              <h1 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
                Finalizar Compra
              </h1>

              <div className="grid lg:grid-cols-3 gap-8">
                {/* Formulário de Dados */}
                <div className="lg:col-span-2 space-y-6">
                  {/* Dados do Cliente */}
                  <Card>
                    <CardHeader>
                      <h2 className="text-xl font-bold text-zinc-900 dark:text-white">
                        Dados do Cliente
                      </h2>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div>
                        <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          Nome Completo *
                        </label>
                        <input
                          type="text"
                          className="w-full px-4 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                          value={customerData.name}
                          onChange={(e) =>
                            setCustomerData({
                              ...customerData,
                              name: e.target.value,
                            })
                          }
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          E-mail *
                        </label>
                        <input
                          type="email"
                          className="w-full px-4 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                          value={customerData.email}
                          onChange={(e) =>
                            setCustomerData({
                              ...customerData,
                              email: e.target.value,
                            })
                          }
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">
                          Telefone *
                        </label>
                        <input
                          type="tel"
                          className="w-full px-4 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white"
                          value={customerData.phone}
                          onChange={(e) =>
                            setCustomerData({
                              ...customerData,
                              phone: e.target.value,
                            })
                          }
                          required
                        />
                      </div>
                    </CardContent>
                  </Card>

                  {/* Carrinho */}
                  <Card>
                    <CardHeader>
                      <h2 className="text-xl font-bold text-zinc-900 dark:text-white flex items-center">
                        <ShoppingCart className="h-5 w-5 mr-2" />
                        Itens do Pedido
                      </h2>
                    </CardHeader>
                    <CardContent>
                      {cart.length === 0 ? (
                        <p className="text-zinc-600 dark:text-zinc-400 text-center py-8">
                          Seu carrinho está vazio
                        </p>
                      ) : (
                        <div className="space-y-4">
                          {cart.map((item) => (
                            <div
                              key={item.id}
                              className="flex justify-between items-start p-4 bg-zinc-50 dark:bg-zinc-900 rounded-lg"
                            >
                              <div>
                                <h3 className="font-semibold text-zinc-900 dark:text-white">
                                  {item.name}
                                </h3>
                                {item.description && (
                                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                                    {item.description}
                                  </p>
                                )}
                                {item.paymentType === "parcelado" &&
                                  item.installments &&
                                  item.installmentValue && (
                                    <p className="text-sm text-indigo-600 dark:text-indigo-400 font-medium mt-1">
                                      {item.installments}x de R${" "}
                                      {item.installmentValue.toLocaleString(
                                        "pt-BR",
                                        {
                                          minimumFractionDigits: 2,
                                          maximumFractionDigits: 2,
                                        },
                                      )}
                                    </p>
                                  )}
                                <p className="text-sm text-zinc-500 dark:text-zinc-500 mt-1">
                                  Quantidade: {item.quantity}
                                </p>
                              </div>
                              <div className="text-right">
                                <p className="font-bold text-zinc-900 dark:text-white">
                                  R${" "}
                                  {(item.price * item.quantity).toLocaleString(
                                    "pt-BR",
                                    {
                                      minimumFractionDigits: 2,
                                    },
                                  )}
                                </p>
                                {item.paymentType === "parcelado" &&
                                  item.installments &&
                                  item.installmentValue && (
                                    <p className="text-xs text-zinc-500 dark:text-zinc-500 mt-1">
                                      Total parcelado
                                    </p>
                                  )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Resumo do Pedido */}
                <div className="lg:col-span-1">
                  <Card className="sticky top-24">
                    <CardHeader>
                      <h2 className="text-xl font-bold text-zinc-900 dark:text-white">
                        Resumo do Pedido
                      </h2>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {/* Cupons e Descontos */}
                      <div className="space-y-3">
                        {/* Desconto Primeiro Acesso */}
                        {isFirstVisitDiscount && (
                          <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center">
                                <Gift className="h-4 w-4 text-green-600 dark:text-green-400 mr-2" />
                                <span className="text-sm font-medium text-green-700 dark:text-green-300">
                                  Desconto Primeiro Acesso
                                </span>
                              </div>
                              <span className="text-sm font-bold text-green-600 dark:text-green-400">
                                -10%
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Cupom Aplicado */}
                        {appliedCoupon && (
                          <div className="p-3 bg-indigo-50 dark:bg-indigo-900/20 rounded-lg border border-indigo-200 dark:border-indigo-800">
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center">
                                <Tag className="h-4 w-4 text-indigo-600 dark:text-indigo-400 mr-2" />
                                <span className="text-sm font-medium text-indigo-700 dark:text-indigo-300">
                                  {appliedCoupon.code}
                                </span>
                              </div>
                              <button
                                onClick={handleRemoveCoupon}
                                className="text-red-600 hover:text-red-700"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                            <p className="text-xs text-indigo-600 dark:text-indigo-400">
                              {appliedCoupon.description}
                            </p>
                          </div>
                        )}

                        {/* Campo de Cupom */}
                        {!appliedCoupon && (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <input
                                type="text"
                                placeholder="Código do cupom"
                                className="flex-1 px-4 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm"
                                value={couponCode}
                                onChange={(e) =>
                                  setCouponCode(e.target.value.toUpperCase())
                                }
                                onKeyPress={(e) =>
                                  e.key === "Enter" && handleApplyCoupon()
                                }
                              />
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={handleApplyCoupon}
                                className="whitespace-nowrap"
                              >
                                Aplicar
                              </Button>
                            </div>
                            {couponError && (
                              <p className="text-xs text-red-600 dark:text-red-400">
                                {couponError}
                              </p>
                            )}
                            {couponSuccess && (
                              <p className="text-xs text-green-600 dark:text-green-400">
                                Cupom aplicado com sucesso!
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Totais */}
                      <div className="border-t border-zinc-200 dark:border-zinc-700 pt-4 space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="text-zinc-600 dark:text-zinc-400">
                            Subtotal
                          </span>
                          <span className="text-zinc-900 dark:text-white">
                            R${" "}
                            {subtotal.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        {totalDiscount > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-green-600 dark:text-green-400">
                              Desconto
                            </span>
                            <span className="text-green-600 dark:text-green-400 font-semibold">
                              -R${" "}
                              {totalDiscount.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between text-lg font-bold pt-2 border-t border-zinc-200 dark:border-zinc-700">
                          <span className="text-zinc-900 dark:text-white">
                            Total
                          </span>
                          <span className="text-indigo-600 dark:text-indigo-400">
                            R${" "}
                            {total.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        {cart.some(
                          (item) =>
                            item.paymentType === "parcelado" &&
                            item.installments &&
                            item.installmentValue,
                        ) && (
                          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-700">
                            {cart
                              .filter(
                                (item) =>
                                  item.paymentType === "parcelado" &&
                                  item.installments &&
                                  item.installmentValue,
                              )
                              .map((item) => (
                                <div
                                  key={item.id}
                                  className="text-sm text-zinc-600 dark:text-zinc-400"
                                >
                                  <p>
                                    {item.name}: {item.installments}x de R${" "}
                                    {item.installmentValue!.toLocaleString(
                                      "pt-BR",
                                      {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      },
                                    )}
                                  </p>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>

                      {/* Botão de Pagamento */}
                      <Button
                        variant="gradient"
                        size="lg"
                        className="w-full"
                        onClick={handleCheckout}
                        disabled={loading || cart.length === 0}
                      >
                        {loading ? (
                          <>
                            <Loader2 className="h-5 w-5 mr-2 animate-spin" />
                            Processando...
                          </>
                        ) : (
                          <>
                            <CreditCard className="h-5 w-5 mr-2" />
                            Finalizar Pagamento
                          </>
                        )}
                      </Button>

                      <p className="text-xs text-center text-zinc-500 dark:text-zinc-500">
                        Pagamento seguro via Stripe
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </div>
          </Container>
        </Section>
      </main>
    </div>
  );
}
