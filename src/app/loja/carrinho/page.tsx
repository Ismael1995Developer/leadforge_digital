"use client";

import { useState, useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import { ShoppingCart, Trash2, Plus, Minus } from "lucide-react";
import Link from "next/link";
import Image from "next/image";

interface CartItem {
  id: number;
  name: string;
  price: number;
  quantity: number;
  image?: string;
  permalink: string;
}

export default function CarrinhoPage() {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Buscar itens do localStorage (simulado - em produção viria do WooCommerce)
    const storedCart = localStorage.getItem("woocommerce_cart");
    if (storedCart) {
      try {
        setCartItems(JSON.parse(storedCart));
      } catch (error) {
        console.error("Erro ao carregar carrinho:", error);
      }
    }
    setLoading(false);
  }, []);

  const updateQuantity = (id: number, newQuantity: number) => {
    if (newQuantity <= 0) {
      removeItem(id);
      return;
    }
    const updated = cartItems.map((item) =>
      item.id === id ? { ...item, quantity: newQuantity } : item,
    );
    setCartItems(updated);
    localStorage.setItem("woocommerce_cart", JSON.stringify(updated));
  };

  const removeItem = (id: number) => {
    const updated = cartItems.filter((item) => item.id !== id);
    setCartItems(updated);
    localStorage.setItem("woocommerce_cart", JSON.stringify(updated));
  };

  const subtotal = cartItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-orange-500 mx-auto"></div>
          <p className="mt-4 text-zinc-600">Carregando carrinho...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white">
      <HeaderLoja />
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-6xl mx-auto">
            <h1 className="text-3xl font-bold text-zinc-900 mb-8">
              Carrinho de Compras
            </h1>

            {cartItems.length === 0 ? (
              <Card>
                <CardContent className="p-12 text-center">
                  <ShoppingCart className="h-16 w-16 text-zinc-400 mx-auto mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 mb-2">
                    Seu carrinho está vazio
                  </h2>
                  <p className="text-zinc-600 mb-6">
                    Adicione produtos ao carrinho para continuar.
                  </p>
                  <Button variant="gradient" size="lg" asChild>
                    <Link href="/loja">Continuar Comprando</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="grid lg:grid-cols-3 gap-8">
                {/* Lista de Itens */}
                <div className="lg:col-span-2 space-y-4">
                  {cartItems.map((item) => (
                    <Card key={item.id} className="overflow-hidden">
                      <CardContent className="p-4">
                        <div className="flex gap-4">
                          {item.image && (
                            <div className="relative w-24 h-24 flex-shrink-0 rounded-lg overflow-hidden bg-zinc-100">
                              <Image
                                src={item.image}
                                alt={item.name}
                                fill
                                className="object-cover"
                                sizes="96px"
                                unoptimized={true}
                              />
                            </div>
                          )}
                          <div className="flex-1">
                            <h3 className="font-semibold text-zinc-900 mb-1">
                              {item.name}
                            </h3>
                            <p className="text-lg font-bold text-orange-600 mb-3">
                              R${" "}
                              {item.price.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </p>
                            <div className="flex items-center gap-4">
                              <div className="flex items-center gap-2 border border-zinc-300 rounded-lg">
                                <button
                                  onClick={() =>
                                    updateQuantity(item.id, item.quantity - 1)
                                  }
                                  className="p-2 hover:bg-zinc-100"
                                >
                                  <Minus className="h-4 w-4" />
                                </button>
                                <span className="px-4 py-2 font-semibold">
                                  {item.quantity}
                                </span>
                                <button
                                  onClick={() =>
                                    updateQuantity(item.id, item.quantity + 1)
                                  }
                                  className="p-2 hover:bg-zinc-100"
                                >
                                  <Plus className="h-4 w-4" />
                                </button>
                              </div>
                              <button
                                onClick={() => removeItem(item.id)}
                                className="text-red-600 hover:text-red-700"
                              >
                                <Trash2 className="h-5 w-5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>

                {/* Resumo do Pedido */}
                <div className="lg:col-span-1">
                  <Card className="sticky top-24">
                    <CardContent className="p-6">
                      <h2 className="text-xl font-bold text-zinc-900 mb-4">
                        Resumo do Pedido
                      </h2>
                      <div className="space-y-3 mb-6">
                        <div className="flex justify-between text-zinc-600">
                          <span>Subtotal</span>
                          <span>
                            R${" "}
                            {subtotal.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        <div className="flex justify-between text-zinc-600">
                          <span>Frete</span>
                          <span>Calculado no checkout</span>
                        </div>
                        <div className="border-t border-zinc-200 pt-3 flex justify-between text-lg font-bold text-zinc-900">
                          <span>Total</span>
                          <span>
                            R${" "}
                            {subtotal.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                      </div>
                      <Button
                        variant="gradient"
                        size="lg"
                        className="w-full mb-4"
                        asChild
                      >
                        <Link href="/loja/checkout">Finalizar Compra</Link>
                      </Button>
                      <Button variant="outline" className="w-full" asChild>
                        <Link href="/loja">Continuar Comprando</Link>
                      </Button>
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}
          </div>
        </Container>
      </Section>
    </div>
  );
}
