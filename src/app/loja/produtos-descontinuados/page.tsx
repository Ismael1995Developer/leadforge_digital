"use client";

import { useState, useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { HeaderLoja } from "@/app/loja/components/HeaderLoja";
import { ProductsList } from "@/app/loja/components/ProductsList";
import {
  ArrowLeft,
  Tag,
  Sparkles,
  Gift,
  Package,
  AlertCircle,
} from "lucide-react";
import Link from "next/link";
import type { Product } from "../types";

function ProdutosDescontinuadosContent() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [couponCode, setCouponCode] = useState<string | null>(null);

  // Usar window.location.search ao invés de useSearchParams para evitar problemas de hidratação
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const coupon = params.get("coupon");
      setCouponCode(coupon);

      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "produtos-descontinuados/page.tsx:27",
            message: "ProdutosDescontinuadosContent mount",
            data: { coupon, hasCoupon: !!coupon },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "B",
          }),
        },
      ).catch(() => {});
      // #endregion
    }
  }, []);

  useEffect(() => {
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "produtos-descontinuados/page.tsx:25",
        message: "useEffect fetchProducts entry",
        data: { loading, error: error || null, productsCount: products.length },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion

    const fetchProducts = async () => {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch(
          "/api/woocommerce/discontinued-products?per_page=50",
        );

        if (!response.ok) {
          throw new Error("Erro ao buscar ofertas especiais");
        }

        const data = await response.json();

        if (data.error) {
          throw new Error(data.error);
        }

        // Converter produtos para o formato esperado
        interface WooCommerceProduct {
          id: number;
          name: string;
          slug: string;
          permalink: string;
          price: string;
          sale_price?: string;
          regular_price?: string;
          on_sale?: boolean;
          stock_status?: string;
          stock_quantity?: number | null;
          categories?: Array<{ id: number; name: string; slug: string }>;
          tags?: Array<{ id: number; name: string; slug: string }>;
          attributes?: Array<{ id: number; name: string; options: string[] }>;
          images?: Array<{ src: string; alt: string }>;
          short_description?: string;
          date_created?: string;
          meta_data?: Array<{ key: string; value: string | number | boolean }>;
        }
        const formattedProducts: Product[] = data.products.map(
          (p: WooCommerceProduct) => ({
            id: p.id,
            name: p.name,
            slug: p.slug,
            permalink: p.permalink,
            price: p.price || "0",
            sale_price: p.sale_price || "",
            regular_price: p.regular_price || p.price || "0",
            on_sale: p.on_sale || false,
            stock_status: p.stock_status || "instock",
            stock_quantity: p.stock_quantity,
            categories: p.categories || [],
            tags: p.tags || [],
            attributes: p.attributes || [],
            images: p.images || [],
            short_description: p.short_description || "",
            date_created: p.date_created,
            meta_data: p.meta_data || [],
          }),
        );

        setProducts(formattedProducts);
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "produtos-descontinuados/page.tsx:65",
              message: "fetchProducts success",
              data: { productsCount: formattedProducts.length },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "B",
            }),
          },
        ).catch(() => {});
        // #endregion
      } catch (err) {
        console.error("Erro ao buscar produtos:", err);
        const errorMessage =
          err instanceof Error
            ? err.message
            : "Erro ao carregar ofertas especiais";
        setError(errorMessage);
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "produtos-descontinuados/page.tsx:75",
              message: "fetchProducts error",
              data: {
                error: errorMessage,
                errorType: err instanceof Error ? err.name : "unknown",
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "B",
            }),
          },
        ).catch(() => {});
        // #endregion
      } finally {
        setLoading(false);
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "produtos-descontinuados/page.tsx:88",
              message: "fetchProducts finally",
              data: { loading: false, productsCount: products.length },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "B",
            }),
          },
        ).catch(() => {});
        // #endregion
      }
    };

    fetchProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-white">
      <HeaderLoja />
      <Section className="pt-24 !bg-transparent pb-20">
        <Container>
          <div className="max-w-7xl mx-auto">
            {/* Botão Voltar */}
            <div className="mb-6">
              <Button variant="outline" asChild>
                <Link href="/loja">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Voltar para Loja
                </Link>
              </Button>
            </div>

            {/* Header com cupom destacado */}
            <div className="mb-8">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-3 bg-orange-100 rounded-lg">
                  <Sparkles className="h-6 w-6 text-orange-600" />
                </div>
                <div>
                  <h1 className="text-3xl font-bold text-zinc-900">
                    Ofertas Especiais
                  </h1>
                  <p className="text-zinc-600 mt-1">
                    Produtos selecionados com desconto exclusivo
                  </p>
                </div>
              </div>

              {/* Banner de cupom se houver */}
              {couponCode && (
                <Card className="bg-gradient-to-r from-green-50 to-emerald-50 border-2 border-green-300 mb-6">
                  <CardContent className="p-6">
                    <div className="flex items-center justify-between flex-wrap gap-4">
                      <div className="flex items-center gap-4">
                        <div className="p-3 bg-green-500 rounded-full">
                          <Gift className="h-6 w-6 text-white" />
                        </div>
                        <div>
                          <h3 className="text-lg font-bold text-green-800">
                            Cupom de Desconto Ativo!
                          </h3>
                          <p className="text-green-700">
                            Use o cupom{" "}
                            <span className="font-mono font-bold">
                              {couponCode}
                            </span>{" "}
                            no checkout
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Tag className="h-5 w-5 text-green-600" />
                        <span className="text-2xl font-bold text-green-600">
                          {couponCode}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>

            {/* Lista de produtos */}
            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                {[...Array(8)].map((_, i) => (
                  <Card key={i} className="animate-pulse">
                    <CardContent className="p-4">
                      <div className="w-full h-48 bg-zinc-200 rounded-lg mb-4" />
                      <div className="h-4 bg-zinc-200 rounded w-3/4 mb-2" />
                      <div className="h-4 bg-zinc-200 rounded w-1/2" />
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : error ? (
              <Card>
                <CardContent className="p-12 text-center">
                  <AlertCircle className="h-16 w-16 text-zinc-400 mx-auto mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 mb-2">
                    Erro ao carregar produtos
                  </h2>
                  <p className="text-zinc-600 mb-6">{error}</p>
                  <Button
                    variant="gradient"
                    onClick={() => window.location.reload()}
                  >
                    Tentar Novamente
                  </Button>
                </CardContent>
              </Card>
            ) : products.length === 0 ? (
              <Card>
                <CardContent className="p-12 text-center">
                  <Package className="h-16 w-16 text-zinc-400 mx-auto mb-4" />
                  <h2 className="text-2xl font-bold text-zinc-900 mb-2">
                    Nenhuma oferta especial disponível
                  </h2>
                  <p className="text-zinc-600 mb-6">
                    Não há ofertas especiais no momento.
                  </p>
                  <Button variant="gradient" asChild>
                    <Link href="/loja">Ver Todos os Produtos</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <>
                <div className="mb-6">
                  <p className="text-zinc-600">
                    Encontrados{" "}
                    <span className="font-bold text-zinc-900">
                      {products.length}
                    </span>{" "}
                    {products.length === 1
                      ? "produto em oferta"
                      : "produtos em oferta"}
                  </p>
                </div>
                <ProductsList products={products} />
              </>
            )}
          </div>
        </Container>
      </Section>
    </div>
  );
}

export default function ProdutosDescontinuadosPage() {
  // #region agent log
  if (typeof window !== "undefined") {
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "produtos-descontinuados/page.tsx:202",
        message: "ProdutosDescontinuadosPage render",
        data: { isClient: true },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "C",
      }),
    }).catch(() => {});
  }
  // #endregion

  return <ProdutosDescontinuadosContent />;
}
