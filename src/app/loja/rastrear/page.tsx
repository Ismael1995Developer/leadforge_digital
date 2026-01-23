"use client";

import { useState } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import { Package, Search, ArrowLeft } from "lucide-react";
import Link from "next/link";

interface OrderItem {
  id: number;
  name: string;
  quantity: number;
  price: string;
}

interface WooCommerceOrder {
  id: number;
  status: string;
  total: string;
  date_created: string;
  line_items: OrderItem[];
  shipping?: {
    first_name?: string;
    last_name?: string;
    address_1: string;
    city: string;
    state: string;
    postcode: string;
  };
}

export default function RastrearEncomendaPage() {
  const [trackingCode, setTrackingCode] = useState("");
  const [order, setOrder] = useState<WooCommerceOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSearch = async () => {
    if (!trackingCode.trim()) {
      setError("Por favor, informe o código de rastreamento");
      return;
    }

    setLoading(true);
    setError("");

    try {
      // Buscar pedido via API WooCommerce
      const response = await fetch(`/api/woocommerce/orders/${trackingCode}`);

      if (!response.ok) {
        throw new Error("Pedido não encontrado");
      }

      const data = await response.json();
      setOrder(data);
    } catch {
      setError("Pedido não encontrado. Verifique o código de rastreamento.");
      setOrder(null);
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "completed":
        return "text-green-600 bg-green-50";
      case "processing":
        return "text-blue-600 bg-blue-50";
      case "on-hold":
        return "text-yellow-600 bg-yellow-50";
      default:
        return "text-zinc-600 bg-zinc-50";
    }
  };

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      completed: "Concluído",
      processing: "Processando",
      "on-hold": "Aguardando",
      pending: "Pendente",
      cancelled: "Cancelado",
      refunded: "Reembolsado",
    };
    return labels[status] || status;
  };

  return (
    <div className="min-h-screen bg-white">
      <HeaderLoja />
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-4xl mx-auto">
            {/* Botão Voltar */}
            <div className="mb-6">
              <Button variant="outline" asChild>
                <Link href="/loja">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Voltar para Loja
                </Link>
              </Button>
            </div>

            <div className="text-center mb-8">
              <Package className="h-16 w-16 text-orange-500 mx-auto mb-4" />
              <h1 className="text-3xl font-bold text-zinc-900 mb-2">
                Rastrear Encomenda
              </h1>
              <p className="text-zinc-600">
                Digite o número do pedido ou código de rastreamento
              </p>
            </div>

            <Card className="mb-8 shadow-lg border-2 border-zinc-200">
              <CardContent className="p-6 bg-white">
                <div className="flex gap-4">
                  <input
                    type="text"
                    value={trackingCode}
                    onChange={(e) => setTrackingCode(e.target.value)}
                    placeholder="Número do pedido ou código de rastreamento"
                    className="flex-1 px-4 py-3 border-2 border-zinc-400 rounded-lg bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
                    onKeyPress={(e) => e.key === "Enter" && handleSearch()}
                  />
                  <Button
                    variant="gradient"
                    onClick={handleSearch}
                    disabled={loading}
                  >
                    <Search className="h-5 w-5 mr-2" />
                    {loading ? "Buscando..." : "Rastrear"}
                  </Button>
                </div>
                {error && (
                  <p className="text-red-700 font-semibold text-sm mt-4 bg-red-50 px-3 py-2 rounded border border-red-300">
                    {error}
                  </p>
                )}
              </CardContent>
            </Card>

            {order && (
              <Card className="shadow-xl border-2 border-zinc-300">
                <CardContent className="p-6 bg-white">
                  <div className="space-y-6">
                    <div className="flex items-center justify-between pb-4 border-b-2 border-zinc-300">
                      <div>
                        <h2 className="text-2xl font-bold text-zinc-900">
                          Pedido #{order.id}
                        </h2>
                        <p className="text-sm text-zinc-700 font-medium">
                          Data:{" "}
                          {new Date(order.date_created).toLocaleDateString(
                            "pt-BR",
                          )}
                        </p>
                      </div>
                      <span
                        className={`px-4 py-2 rounded-full text-sm font-semibold ${getStatusColor(
                          order.status,
                        )}`}
                      >
                        {getStatusLabel(order.status)}
                      </span>
                    </div>

                    <div>
                      <h3 className="font-bold text-zinc-900 mb-3 text-lg">
                        Itens do Pedido
                      </h3>
                      <div className="space-y-2">
                        {order.line_items?.map((item: OrderItem) => (
                          <div
                            key={item.id}
                            className="flex justify-between py-2 border-b-2 border-zinc-200"
                          >
                            <span className="text-zinc-800 font-medium">
                              {item.name} x {item.quantity}
                            </span>
                            <span className="font-bold text-zinc-900">
                              R${" "}
                              {parseFloat(item.price).toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4 pt-4 border-t-2 border-zinc-300">
                      <div>
                        <h3 className="font-bold text-zinc-900 mb-2 text-lg">
                          Endereço de Entrega
                        </h3>
                        <p className="text-sm text-zinc-700 font-medium">
                          {order.shipping?.first_name}{" "}
                          {order.shipping?.last_name}
                          <br />
                          {order.shipping?.address_1}
                          <br />
                          {order.shipping?.city}, {order.shipping?.state}{" "}
                          {order.shipping?.postcode}
                        </p>
                      </div>
                      <div>
                        <h3 className="font-bold text-zinc-900 mb-2 text-lg">
                          Total do Pedido
                        </h3>
                        <p className="text-2xl font-bold text-orange-600">
                          R${" "}
                          {parseFloat(order.total).toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </Container>
      </Section>
    </div>
  );
}
