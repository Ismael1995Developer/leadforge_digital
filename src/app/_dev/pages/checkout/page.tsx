"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Container } from "../../../../components/ui/Container";
import { Section } from "../../../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../../../components/ui/Card";
import { Button } from "../../../../components/ui/Button";
import { Sparkles, Loader2, ShoppingCart, ArrowLeft } from "lucide-react";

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

export default function ServicosCheckoutPage() {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [customerData, setCustomerData] = useState({
    name: "",
    email: "",
    phone: "",
  });

  // Carregar carrinho do localStorage ou query params
  useEffect(() => {
    // Verificar se há dados na URL (vindo de outra página)
    const params = new URLSearchParams(window.location.search);
    const item = params.get("item");
    const price = params.get("price");
    const name = params.get("name");

    if (item && price && name) {
      // O preço vem na URL como string (pode ser já processado ou não)
      let priceValue: number;

      // Se o preço já é um número simples (sem formatação), usar diretamente
      if (!isNaN(parseFloat(price)) && /^\d+\.?\d*$/.test(price)) {
        priceValue = parseFloat(price);
      } else {
        // Processar preço formatado (formato brasileiro ou com caracteres)
        let cleaned = price.replace(/[^\d,.]/g, "");

        // Se tem vírgula, assumir formato brasileiro (1.299,00)
        if (cleaned.includes(",")) {
          // Remover pontos (separadores de milhar) e substituir vírgula por ponto
          cleaned = cleaned.replace(/\./g, "").replace(",", ".");
        } else {
          // Se não tem vírgula, remover pontos (assumir que são separadores de milhar)
          cleaned = cleaned.replace(/\./g, "");
        }

        priceValue = parseFloat(cleaned);
      }

      // Validar se o valor é válido
      if (isNaN(priceValue) || priceValue <= 0) {
        console.error("Preço inválido:", price, "→", priceValue);
        return;
      }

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

      if (paymentType === "parcelado" && installments) {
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
        paymentType: paymentType || undefined,
        installments: installments,
        installmentValue: installmentValue,
      };

      setCart([cartItem]);
    }
  }, []);

  // Calcular totais (sem cupons/automação, apenas somatório simples)
  const subtotal = cart.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );

  const total = subtotal;

  // Antes: processava pagamento com Stripe e criava sessão de checkout.
  // Agora: envia os dados do pedido por e-mail ou WhatsApp para fechamento manual.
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
      const messageLines = [
        `Olá, meu nome é ${customerData.name}.`,
        `E-mail: ${customerData.email}`,
        `Telefone: ${customerData.phone}`,
        "",
        "Tenho interesse em contratar os seguintes serviços:",
        ...cart.map(
          (item) =>
            `- ${item.name} — R$ ${item.price.toLocaleString("pt-BR", {
              minimumFractionDigits: 2,
            })}`,
        ),
        "",
        `Total estimado: R$ ${total.toLocaleString("pt-BR", {
          minimumFractionDigits: 2,
        })}`,
      ];

      const message = encodeURIComponent(messageLines.join("\n"));
      window.open(`https://wa.me/5551999999999?text=${message}`, "_blank");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen">
      <header className="fixed top-0 left-0 right-0 z-40 border-b border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-4 py-3">
        <div className="max-w-6xl mx-auto flex items-center gap-4">
          <Link
            href="/dev"
            className="flex items-center gap-2 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar ao /dev
          </Link>
        </div>
      </header>
      <main>
        <Section className="pt-32 pb-16 min-h-screen bg-zinc-50 dark:bg-zinc-900">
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
                                {(item.paymentType === "mensal" ||
                                  item.paymentType === "anual") && (
                                  <p className="text-xs text-indigo-600 dark:text-indigo-400 mt-1">
                                    Recorrência:{" "}
                                    {item.paymentType === "mensal"
                                      ? "Mensal"
                                      : "Anual"}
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
                                {item.paymentType === "parcelado" &&
                                item.installments &&
                                item.installmentValue ? (
                                  <p className="font-bold text-indigo-600 dark:text-indigo-400">
                                    {item.installments}x de R${" "}
                                    {item.installmentValue.toLocaleString(
                                      "pt-BR",
                                      {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      },
                                    )}
                                  </p>
                                ) : (
                                  <>
                                    <p className="font-bold text-zinc-900 dark:text-white">
                                      R${" "}
                                      {(
                                        item.price * item.quantity
                                      ).toLocaleString("pt-BR", {
                                        minimumFractionDigits: 2,
                                      })}
                                    </p>
                                    {item.paymentType === "avista" && (
                                      <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1">
                                        Pagamento à vista
                                      </p>
                                    )}
                                  </>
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
                        {/* Área de cupons removida – agora o foco é contato direto para negociação. */}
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
                        <div className="flex justify-between text-lg font-bold pt-2 border-t border-zinc-200 dark:border-zinc-700">
                          <span className="text-zinc-900 dark:text-white">
                            Total
                          </span>
                          {cart.some(
                            (item) =>
                              item.paymentType === "parcelado" &&
                              item.installments &&
                              item.installmentValue,
                          ) ? (
                            <div className="text-right">
                              <p className="text-indigo-600 dark:text-indigo-400">
                                {(() => {
                                  const item = cart.find(
                                    (item) =>
                                      item.paymentType === "parcelado" &&
                                      item.installments &&
                                      item.installmentValue,
                                  );
                                  if (
                                    item &&
                                    item.installments &&
                                    item.installmentValue
                                  ) {
                                    return `${item.installments}x de R$ ${item.installmentValue.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                                  }
                                  return `R$ ${total.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;
                                })()}
                              </p>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                                Total: R${" "}
                                {total.toLocaleString("pt-BR", {
                                  minimumFractionDigits: 2,
                                })}
                              </p>
                            </div>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              R${" "}
                              {total.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                              })}
                            </span>
                          )}
                        </div>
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
                            <Sparkles className="h-5 w-5 mr-2" />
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
