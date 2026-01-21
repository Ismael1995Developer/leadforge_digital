"use client";

import { useState, useEffect } from "react";
import {
  X,
  ShoppingCart,
  Trash2,
  Minus,
  Plus,
  Percent,
  Sparkles,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import Link from "next/link";
import Image from "next/image";

interface CartItem {
  id: string;
  name: string;
  price: number;
  regularPrice?: number;
  quantity: number;
  image?: string;
  description?: string;
  discount?: number;
}

interface MiniCartProps {
  isOpen: boolean;
  onClose: () => void;
}

export function MiniCart({ isOpen, onClose }: MiniCartProps) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [wcUrl, setWcUrl] = useState<string>("");

  useEffect(() => {
    const loadCart = () => {
      if (typeof window !== "undefined") {
        const savedCart = localStorage.getItem("checkoutCart");
        if (savedCart) {
          try {
            const items = JSON.parse(savedCart);
            // Calcular descontos se houver regularPrice
            interface CartItem {
              regularPrice?: number;
              price: number;
              [key: string]: unknown;
            }
            const itemsWithDiscount = items.map((item: CartItem) => {
              if (item.regularPrice && item.regularPrice > item.price) {
                const discount = Math.round(
                  ((item.regularPrice - item.price) / item.regularPrice) * 100,
                );
                return { ...item, discount };
              }
              return item;
            });
            setCart(itemsWithDiscount);
          } catch {
            setCart([]);
          }
        } else {
          setCart([]);
        }
      }
    };
    loadCart();

    // Buscar URL do WooCommerce
    const url =
      process.env.NEXT_PUBLIC_WC_URL || "https://word.ismaelcode.dev.br";
    setWcUrl(url);

    if (typeof window !== "undefined") {
      window.addEventListener("storage", loadCart);
      const interval = setInterval(loadCart, 500);
      return () => {
        window.removeEventListener("storage", loadCart);
        clearInterval(interval);
      };
    }
  }, []);

  const removeItem = (id: string) => {
    const newCart = cart.filter((item) => item.id !== id);
    setCart(newCart);
    if (typeof window !== "undefined") {
      localStorage.setItem("checkoutCart", JSON.stringify(newCart));
    }
  };

  const updateQuantity = (id: string, newQuantity: number) => {
    if (newQuantity < 1) {
      removeItem(id);
      return;
    }
    const newCart = cart.map((item) =>
      item.id === id ? { ...item, quantity: newQuantity } : item,
    );
    setCart(newCart);
    if (typeof window !== "undefined") {
      localStorage.setItem("checkoutCart", JSON.stringify(newCart));
    }
  };

  const subtotal = cart.reduce(
    (sum, item) => sum + (item.regularPrice || item.price) * item.quantity,
    0,
  );
  const totalDiscount = cart.reduce((sum, item) => {
    if (item.regularPrice && item.regularPrice > item.price) {
      return sum + (item.regularPrice - item.price) * item.quantity;
    }
    return sum;
  }, 0);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const handleCheckout = async () => {
    setLoading(true);
    try {
      // Verificar se há produtos WooCommerce no carrinho
      const hasWooCommerceProducts = cart.some((item) =>
        item.id.toString().startsWith("wc-"),
      );

      if (hasWooCommerceProducts) {
        // Construir URL de checkout do WooCommerce
        const cartParams: string[] = [];

        cart.forEach((item) => {
          // Extrair product_id e variation_id do ID do item
          const itemId = item.id.toString().replace("wc-", "");
          const parts = itemId.split("-");
          const productId = parts[0];
          const variationId = parts.length > 1 ? parts[1] : null;

          if (variationId) {
            cartParams.push(`add-to-cart=${productId}`);
            cartParams.push(`variation_id[${productId}]=${variationId}`);
            cartParams.push(`quantity[${productId}]=${item.quantity}`);
          } else {
            cartParams.push(`add-to-cart=${productId}`);
            cartParams.push(`quantity[${productId}]=${item.quantity}`);
          }
        });

        const checkoutUrl = `${wcUrl}/checkout/?${cartParams.join("&")}`;
        window.location.href = checkoutUrl;
      } else {
        // Para produtos não-WooCommerce, usar checkout padrão
        window.location.href = "/loja/checkout";
      }
    } catch (error) {
      console.error("Erro ao processar checkout:", error);
      alert("Erro ao processar checkout. Tente novamente.");
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Overlay escuro com blur melhorado */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md z-[60] transition-opacity"
        onClick={onClose}
      />

      {/* Popup centralizado - Melhorado */}
      <div className="fixed inset-0 flex items-center justify-center z-[70] p-4 pointer-events-none">
        <div
          className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col transform transition-all animate-fade-in-up pointer-events-auto overflow-hidden"
          onClick={(e) => e.stopPropagation()}
          style={{ marginTop: "auto", marginBottom: "auto" }}
        >
          {/* Header - Melhorado */}
          <div className="flex items-center justify-between p-6 border-b-2 border-orange-200 bg-gradient-to-r from-orange-500 via-orange-600 to-orange-500">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-white/20 backdrop-blur-sm rounded-xl">
                <ShoppingCart className="h-7 w-7 text-white" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-white">
                  Carrinho de Compras
                </h2>
                {cart.length > 0 && (
                  <p className="text-sm text-orange-100 mt-0.5">
                    {cart.length} {cart.length === 1 ? "item" : "itens"} no
                    carrinho
                  </p>
                )}
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-white/20 transition-colors text-white"
              aria-label="Fechar carrinho"
            >
              <X className="h-6 w-6" />
            </button>
          </div>

          {/* Lista de produtos - Scrollável com melhor design */}
          <div className="flex-1 overflow-y-auto p-6 bg-gradient-to-b from-zinc-50 to-white">
            {cart.length === 0 ? (
              <div className="text-center py-16">
                <div className="inline-flex items-center justify-center w-28 h-28 rounded-full bg-gradient-to-br from-orange-100 to-orange-200 mb-6">
                  <ShoppingCart className="h-14 w-14 text-orange-500" />
                </div>
                <p className="text-2xl font-bold text-zinc-900 mb-2">
                  Seu carrinho está vazio
                </p>
                <p className="text-zinc-600 mb-6">
                  Adicione produtos ao carrinho para continuar
                </p>
                <Button
                  variant="gradient"
                  size="lg"
                  className="mt-2"
                  onClick={onClose}
                  asChild
                >
                  <Link href="/loja">
                    <Sparkles className="h-5 w-5 mr-2" />
                    Ver Produtos
                  </Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                {cart.map((item) => (
                  <div
                    key={item.id}
                    className="flex gap-4 p-5 border-2 border-zinc-200 rounded-2xl hover:border-orange-400 hover:shadow-lg transition-all bg-white"
                  >
                    {/* Imagem do produto - Maior */}
                    {item.image ? (
                      <div className="relative w-28 h-28 flex-shrink-0 rounded-xl overflow-hidden border-2 border-zinc-200 shadow-md">
                        <Image
                          src={item.image}
                          alt={item.name}
                          fill
                          className="object-cover"
                          sizes="112px"
                          unoptimized={true}
                        />
                      </div>
                    ) : (
                      <div className="w-28 h-28 flex-shrink-0 bg-gradient-to-br from-zinc-100 to-zinc-200 rounded-xl flex items-center justify-center border-2 border-zinc-200 shadow-md">
                        <ShoppingCart className="h-12 w-12 text-zinc-400" />
                      </div>
                    )}

                    {/* Informações do produto - Melhorado */}
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold text-zinc-900 text-lg mb-2 line-clamp-2">
                        {item.name}
                      </h3>
                      {item.description && (
                        <p className="text-sm text-zinc-500 mb-3 line-clamp-1">
                          {item.description}
                        </p>
                      )}

                      {/* Preços e desconto - Melhor layout */}
                      <div className="flex items-center gap-3 mb-3 flex-wrap">
                        {item.regularPrice &&
                          item.regularPrice > item.price && (
                            <>
                              <span className="text-base text-zinc-500 line-through font-medium">
                                R${" "}
                                {(
                                  item.regularPrice * item.quantity
                                ).toLocaleString("pt-BR", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                              <span className="px-3 py-1.5 bg-gradient-to-r from-red-500 to-red-600 text-white text-xs font-bold rounded-full flex items-center gap-1.5 shadow-md">
                                <Percent className="h-3.5 w-3.5" />
                                {item.discount}% OFF
                              </span>
                            </>
                          )}
                      </div>

                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-2xl font-extrabold text-orange-600">
                            R${" "}
                            {(item.price * item.quantity).toLocaleString(
                              "pt-BR",
                              {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              },
                            )}
                          </p>
                          {item.quantity > 1 && (
                            <p className="text-xs text-zinc-500 mt-0.5">
                              R${" "}
                              {item.price.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}{" "}
                              cada
                            </p>
                          )}
                        </div>

                        {/* Controles de quantidade - Melhorado */}
                        <div className="flex items-center gap-2 border-2 border-orange-300 rounded-xl bg-orange-50">
                          <button
                            onClick={() =>
                              updateQuantity(item.id, item.quantity - 1)
                            }
                            className="p-2 hover:bg-orange-200 rounded-lg transition-colors"
                            aria-label="Diminuir quantidade"
                          >
                            <Minus className="h-4 w-4 text-orange-700" />
                          </button>
                          <span className="px-4 py-2 text-base font-bold text-orange-700 min-w-[3rem] text-center bg-white rounded-lg">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() =>
                              updateQuantity(item.id, item.quantity + 1)
                            }
                            className="p-2 hover:bg-orange-200 rounded-lg transition-colors"
                            aria-label="Aumentar quantidade"
                          >
                            <Plus className="h-4 w-4 text-orange-700" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Botão remover - Melhorado */}
                    <button
                      onClick={() => removeItem(item.id)}
                      className="p-3 rounded-xl hover:bg-red-50 transition-colors self-start border-2 border-red-200 hover:border-red-400"
                      aria-label="Remover item"
                    >
                      <Trash2 className="h-5 w-5 text-red-600" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer com total e botões - Melhorado */}
          {cart.length > 0 && (
            <div className="p-6 border-t-2 border-orange-200 bg-gradient-to-br from-orange-50 via-white to-orange-50 space-y-5">
              {/* Resumo de valores - Melhor layout */}
              <div className="space-y-3 bg-white rounded-xl p-4 border-2 border-zinc-200">
                {totalDiscount > 0 && (
                  <>
                    <div className="flex justify-between items-center">
                      <span className="text-zinc-600 font-medium">
                        Subtotal:
                      </span>
                      <span className="text-zinc-500 font-medium line-through">
                        R${" "}
                        {subtotal.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-zinc-600 font-medium flex items-center gap-2">
                        <Percent className="h-4 w-4 text-red-600" />
                        Desconto:
                      </span>
                      <span className="text-red-600 font-bold text-lg">
                        - R${" "}
                        {totalDiscount.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex justify-between items-center pt-3 border-t-2 border-orange-200">
                  <span className="text-xl font-bold text-zinc-900">
                    Total:
                  </span>
                  <span className="text-3xl font-extrabold text-orange-600">
                    R${" "}
                    {total.toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>

              {/* Botões de ação - Melhorados */}
              <div className="flex flex-col gap-3">
                <Button
                  variant="gradient"
                  className="w-full text-lg py-6 font-bold shadow-xl hover:shadow-2xl"
                  size="lg"
                  onClick={handleCheckout}
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-5 w-5 mr-2 animate-spin" />
                      Processando...
                    </>
                  ) : (
                    <>
                      <ShoppingCart className="h-5 w-5 mr-2" />
                      Finalizar Compra
                    </>
                  )}
                </Button>
                <Button
                  variant="outline"
                  className="w-full border-2 border-orange-500 text-orange-600 hover:bg-orange-50 font-semibold py-4"
                  asChild
                  onClick={onClose}
                >
                  <Link href="/loja/carrinho">Ver Carrinho Completo</Link>
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
