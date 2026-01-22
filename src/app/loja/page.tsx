import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardHeader, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import {
  ShoppingBag,
  Package,
  Truck,
  Shield,
  Star,
  Lock,
  CheckCircle2,
  BadgeCheck,
  CreditCard,
  RefreshCw,
  ShieldCheck,
  Flame,
  Clock,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import type { Metadata } from "next";
import {
  getWooCommerceProducts,
  getWooCommerceCategories,
} from "@/lib/woocommerce";
import { LojaContent } from "./components/LojaContent";
import { ProductFilters } from "./components/ProductFilters";
import { ProductsProvider } from "./components/ProductsContext";
import { LeadCapture } from "./components/LeadCapture";
import { CountdownTimer } from "@/components/shared/CountdownTimer";
import {
  lojaPageMetadata,
  generateStoreSchema,
  generateWebsiteSchema,
} from "@/lib/ecommerce-seo";

export const metadata: Metadata = lojaPageMetadata;

// Forçar renderização dinâmica para evitar cache estático que pode mostrar versão antiga
export const dynamic = "force-dynamic";
export const revalidate = 0; // Desabilitar cache

export default async function LojaPage() {
  // Buscar produtos e categorias do WooCommerce
  let products: Awaited<ReturnType<typeof getWooCommerceProducts>> = [];
  let categories: Awaited<ReturnType<typeof getWooCommerceCategories>> = [];
  let errorMessage: string | null = null;

  // Logs para servidor (aparecem em docker logs)
  console.error(
    "[LOJA DEBUG] LojaPage entry - NODE_ENV:",
    process.env.NODE_ENV,
  );
  console.error("[LOJA DEBUG] Env vars check:", {
    WC_API_URL: !!process.env.WC_API_URL,
    WC_CONSUMER_KEY: !!process.env.WC_CONSUMER_KEY,
    WC_CONSUMER_SECRET: !!process.env.WC_CONSUMER_SECRET,
    WC_API_URL_VALUE: process.env.WC_API_URL
      ? `${process.env.WC_API_URL.substring(0, 20)}...`
      : "undefined",
  });

  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "loja/page.tsx:37",
      message: "LojaPage entry",
      data: {
        envCheck: {
          wcApiUrl: !!process.env.WC_API_URL,
          wcConsumerKey: !!process.env.WC_CONSUMER_KEY,
          wcConsumerSecret: !!process.env.WC_CONSUMER_SECRET,
        },
      },
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "A",
    }),
  }).catch(() => {});
  // #endregion

  try {
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "loja/page.tsx:44",
        message: "Before Promise.all",
        data: {},
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion

    console.error(
      "[LOJA DEBUG] Before Promise.all - fetching products and categories",
    );

    [products, categories] = await Promise.all([
      getWooCommerceProducts({
        perPage: 100, // Buscar mais produtos para filtragem
        status: "publish",
        orderby: "date",
        order: "desc",
      }),
      getWooCommerceCategories(),
    ]);

    console.error("[LOJA DEBUG] Promise.all success:", {
      productsCount: products.length,
      categoriesCount: categories.length,
      productsIsArray: Array.isArray(products),
      firstProductId: products[0]?.id,
    });

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "loja/page.tsx:53",
        message: "Promise.all success",
        data: {
          productsCount: products.length,
          categoriesCount: categories.length,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion
  } catch (error) {
    // Erro já é tratado dentro da função, retorna array vazio
    console.error("[LOJA DEBUG] ERROR in catch block:", error);
    console.error("[LOJA DEBUG] Error details:", {
      message: error instanceof Error ? error.message : "unknown",
      name: error instanceof Error ? error.name : "unknown",
      stack:
        error instanceof Error ? error.stack?.substring(0, 500) : "no stack",
    });
    errorMessage = error instanceof Error ? error.message : "Erro desconhecido";

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "loja/page.tsx:57",
        message: "Catch block executed",
        data: {
          errorMessage,
          errorName: error instanceof Error ? error.name : "unknown",
          errorStack:
            error instanceof Error
              ? error.stack?.substring(0, 500)
              : "no stack",
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion
  }

  console.error("[LOJA DEBUG] After try-catch:", {
    productsCount: products.length,
    hasError: !!errorMessage,
    willShowError: products.length === 0,
    errorMessage: errorMessage || null,
    productsIsArray: Array.isArray(products),
    nodeEnv: process.env.NODE_ENV,
  });

  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "loja/page.tsx:62",
      message: "After try-catch",
      data: {
        productsCount: products.length,
        hasError: !!errorMessage,
        willShowError: products.length === 0,
        errorMessage: errorMessage || null,
        productsIsArray: Array.isArray(products),
        nodeEnv: process.env.NODE_ENV,
      },
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "C",
    }),
  }).catch(() => {});
  // #endregion

  // Schema.org para Store e Website
  const storeSchema = generateStoreSchema();
  const websiteSchema = generateWebsiteSchema();

  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "loja/page.tsx:180",
      message: "Before render condition check",
      data: {
        productsLength: products.length,
        willRenderProducts: products.length > 0,
        errorMessage: errorMessage || null,
        productsType: typeof products,
        productsConstructor: products?.constructor?.name,
      },
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "F",
    }),
  }).catch(() => {});
  // #endregion

  // Log adicional quando products.length === 0
  if (products.length === 0) {
    console.error(
      "[LOJA DEBUG] ⚠️ Products array is EMPTY - will show error message",
    );
    console.error("[LOJA DEBUG] Empty products details:", {
      productsLength: products.length,
      errorMessage: errorMessage || null,
      errorIncludesNotConfigured:
        errorMessage?.includes("não configurada") || false,
      willShowConfigMessage: errorMessage?.includes("não configurada") || false,
    });

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "loja/page.tsx:195",
        message: "Products array is empty - will show error",
        data: {
          productsLength: products.length,
          errorMessage: errorMessage || null,
          errorIncludesNotConfigured:
            errorMessage?.includes("não configurada") || false,
          willShowConfigMessage:
            errorMessage?.includes("não configurada") || false,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "F",
      }),
    }).catch(() => {});
    // #endregion
  } else {
    console.error("[LOJA DEBUG] ✅ Products found:", products.length);
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      {/* Schema.org JSON-LD */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(storeSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteSchema) }}
      />
      {/* Container Principal: Sidebar Fixa + Conteúdo Rolável */}
      <ProductsProvider initialProducts={products}>
        {products.length > 0 ? (
          <div className="flex flex-1 pt-14 sm:pt-16">
            {/* Sidebar de Filtros - Ocupa toda altura da tela */}
            <div className="hidden lg:block w-72 xl:w-80 flex-shrink-0 h-[calc(100vh-3.5rem)] sticky top-14 overflow-hidden">
              <div className="h-full overflow-y-auto">
                <Suspense
                  fallback={
                    <div className="p-4 text-zinc-600">
                      Carregando filtros...
                    </div>
                  }
                >
                  <ProductFilters products={products} categories={categories} />
                </Suspense>
              </div>
            </div>

            {/* Container de Conteúdo - Rola independentemente */}
            <div className="flex-1 min-w-0 overflow-y-auto">
              {/* Seção de Ofertas em Destaque - Mais urgente */}
              {products.filter((p) => p.on_sale).length > 0 &&
                (() => {
                  // Função helper para buscar data de término da oferta
                  const getOfferEndDate = (
                    product: (typeof products)[0],
                  ): Date | null => {
                    const getMetaValue = (key: string): string | null => {
                      const meta = product.meta_data?.find(
                        (m) => m.key === key,
                      );
                      return meta ? String(meta.value) : null;
                    };

                    const saleEndDateStr =
                      getMetaValue("_sale_price_dates_to") ||
                      getMetaValue("_offer_end_date") ||
                      getMetaValue("_sale_end_date");

                    if (!saleEndDateStr) return null;

                    try {
                      const date =
                        saleEndDateStr.length === 10
                          ? new Date(parseInt(saleEndDateStr) * 1000)
                          : new Date(saleEndDateStr);
                      return date > new Date() ? date : null;
                    } catch {
                      return null;
                    }
                  };

                  // Buscar a data mais próxima entre os produtos em oferta
                  const saleProducts = products.filter((p) => p.on_sale);
                  const dates = saleProducts
                    .map(getOfferEndDate)
                    .filter((d): d is Date => d !== null)
                    .sort((a, b) => a.getTime() - b.getTime());

                  const nearestDate =
                    dates.length > 0
                      ? dates[0]
                      : new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

                  return (
                    <Section className="!bg-transparent bg-gradient-to-br from-orange-50 via-red-50 to-orange-100 py-8 border-b-4 border-orange-400">
                      <Container size="2xl">
                        <div className="mb-8 text-center">
                          {/* Header com relógio em destaque */}
                          <div className="flex flex-col items-center gap-4 mb-6">
                            <div className="inline-flex items-center gap-3">
                              <div className="relative">
                                <Flame className="h-8 w-8 text-orange-500 animate-pulse" />
                                <div className="absolute -inset-2 bg-orange-500/20 rounded-full blur-md"></div>
                              </div>
                              <h2 className="text-2xl sm:text-3xl font-bold text-zinc-900">
                                Ofertas da Semana
                              </h2>
                            </div>

                            {/* Contador em destaque - Grande e centralizado */}
                            <div className="bg-gradient-to-r from-orange-500 to-red-600 text-white px-8 py-4 rounded-2xl shadow-2xl border-4 border-white/20 backdrop-blur-sm">
                              <div className="flex flex-col items-center gap-2">
                                <div className="flex items-center gap-2 mb-1">
                                  <Clock className="h-6 w-6 animate-pulse" />
                                  <span className="text-sm font-semibold uppercase tracking-wide">
                                    Oferta Termina em
                                  </span>
                                </div>
                                <div className="flex items-center justify-center">
                                  <CountdownTimer endDate={nearestDate} />
                                </div>
                              </div>
                            </div>

                            {/* Badge "Oferta Limitada" - Menor e discreto */}
                            <div className="inline-flex items-center gap-2 bg-red-500/90 text-white px-4 py-1.5 rounded-full text-xs font-bold shadow-lg">
                              <Clock className="h-3 w-3" />
                              <span>Oferta Limitada</span>
                            </div>
                          </div>

                          <p className="text-zinc-700 font-medium">
                            Aproveite nossos melhores descontos - Não perca!
                          </p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                          {products
                            .filter((p) => p.on_sale)
                            .slice(0, 4)
                            .map((product) => {
                              const price = parseFloat(
                                product.sale_price || product.price,
                              );
                              const regularPrice = product.regular_price
                                ? parseFloat(product.regular_price)
                                : null;
                              const discountPercent = regularPrice
                                ? Math.round(
                                    ((regularPrice - price) / regularPrice) *
                                      100,
                                  )
                                : 0;

                              // Buscar data de término da oferta do produto
                              const getMetaValue = (
                                key: string,
                              ): string | null => {
                                const meta = product.meta_data?.find(
                                  (m) => m.key === key,
                                );
                                return meta ? String(meta.value) : null;
                              };

                              const saleEndDateStr =
                                getMetaValue("_sale_price_dates_to") ||
                                getMetaValue("_offer_end_date") ||
                                getMetaValue("_sale_end_date");

                              const saleEndDate = saleEndDateStr
                                ? (() => {
                                    try {
                                      const date =
                                        saleEndDateStr.length === 10
                                          ? new Date(
                                              parseInt(saleEndDateStr) * 1000,
                                            )
                                          : new Date(saleEndDateStr);
                                      return date > new Date() ? date : null;
                                    } catch {
                                      return null;
                                    }
                                  })()
                                : null;

                              const hasActiveCountdown = saleEndDate !== null;

                              return (
                                <Link
                                  key={product.id}
                                  href={`/loja/produtos/${product.slug}`}
                                  className="group"
                                >
                                  <Card className="bg-white border-2 border-orange-300 shadow-lg hover:shadow-xl hover:border-orange-400 transition-all duration-300 card-hover h-full rounded-xl overflow-hidden">
                                    <div className="relative aspect-square overflow-hidden bg-gradient-to-br from-orange-50 to-orange-100">
                                      {product.images?.[0]?.src ? (
                                        <Image
                                          src={product.images[0].src}
                                          alt={product.name}
                                          fill
                                          className="object-cover group-hover:scale-110 transition-transform duration-500"
                                          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                                          unoptimized={true}
                                        />
                                      ) : (
                                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200">
                                          <Package className="h-16 w-16 text-zinc-400" />
                                        </div>
                                      )}
                                      {/* Overlay gradiente */}
                                      <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-black/0 to-black/0 group-hover:from-black/40 transition-all duration-300"></div>

                                      {/* Badge de desconto melhorado */}
                                      <div className="absolute top-3 left-3 bg-gradient-to-r from-red-600 to-red-700 text-white px-3 py-1.5 rounded-full text-sm font-bold shadow-xl backdrop-blur-sm border border-red-400/30">
                                        {discountPercent}% OFF
                                      </div>

                                      {/* Countdown Timer individual do produto - Parte inferior */}
                                      {hasActiveCountdown && (
                                        <div className="absolute bottom-3 left-3 right-3 z-10">
                                          <div className="bg-black/85 backdrop-blur-sm rounded-lg p-2.5 border-2 border-red-500/60 shadow-xl">
                                            <div className="flex items-center justify-center gap-2 mb-1">
                                              <Clock className="h-3.5 w-3.5 text-red-400 animate-pulse" />
                                              <span className="text-[10px] font-bold text-white uppercase tracking-wide">
                                                Termina em
                                              </span>
                                            </div>
                                            <CountdownTimer
                                              endDate={saleEndDate!}
                                              className="justify-center"
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                    <CardContent className="p-5 bg-white">
                                      <h3 className="font-bold text-zinc-900 mb-2.5 line-clamp-2 text-base group-hover:text-orange-600 transition-colors">
                                        {product.name}
                                      </h3>
                                      <div className="flex items-baseline gap-2 mb-1">
                                        {regularPrice && (
                                          <span className="text-sm text-zinc-500 line-through font-medium">
                                            R${" "}
                                            {regularPrice.toLocaleString(
                                              "pt-BR",
                                              {
                                                minimumFractionDigits: 2,
                                                maximumFractionDigits: 2,
                                              },
                                            )}
                                          </span>
                                        )}
                                        <span className="text-2xl font-extrabold text-orange-600 drop-shadow-sm">
                                          R${" "}
                                          {price.toLocaleString("pt-BR", {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}
                                        </span>
                                      </div>
                                      <p className="text-xs text-zinc-600 mt-1">
                                        ou 12x sem juros
                                      </p>
                                    </CardContent>
                                  </Card>
                                </Link>
                              );
                            })}
                        </div>
                      </Container>
                    </Section>
                  );
                })()}

              {/* Área de Produtos */}
              <Section className="!bg-transparent pb-12">
                <Container size="2xl">
                  <Suspense
                    fallback={
                      <div className="text-center py-12">Carregando...</div>
                    }
                  >
                    <LojaContent
                      products={products}
                      categories={categories}
                      showProductsOnly
                    />
                  </Suspense>
                </Container>
              </Section>

              {/* Seção Code Dev - Abaixo dos produtos, mais compacta */}
              <Section className="!bg-transparent bg-gradient-to-b from-white to-zinc-50 py-8">
                <Container size="2xl">
                  {/* Header Section - Reduzido */}
                  <div className="text-center mb-6">
                    <div className="inline-flex items-center justify-center w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-orange-100 mb-3">
                      <ShoppingBag className="h-6 w-6 sm:h-8 sm:w-8 text-orange-500" />
                    </div>
                    <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold text-zinc-900 mb-1">
                      Code Dev
                    </h1>
                    <p className="text-xs sm:text-sm text-zinc-600 max-w-xl mx-auto">
                      Explore nossa seleção de produtos premium
                    </p>
                  </div>

                  {/* Features Cards - Em linha horizontal, mais compactos */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
                    <Card className="bg-gradient-to-br from-orange-50 to-orange-100/50 border-2 border-orange-200 shadow-sm card-hover">
                      <CardHeader className="text-center py-3">
                        <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-orange-500 mb-2">
                          <Package className="h-5 w-5 text-white" />
                        </div>
                        <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                          Produtos Selecionados
                        </h3>
                        <p className="text-[10px] text-zinc-600">
                          Apenas produtos de alta qualidade
                        </p>
                      </CardHeader>
                    </Card>

                    <Card className="bg-gradient-to-br from-blue-50 to-blue-100/50 border-2 border-blue-200 shadow-sm card-hover">
                      <CardHeader className="text-center py-3">
                        <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-blue-600 mb-2">
                          <Truck className="h-5 w-5 text-white" />
                        </div>
                        <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                          Entrega Rápida
                        </h3>
                        <p className="text-[10px] text-zinc-600">
                          Enviamos para todo o Brasil
                        </p>
                      </CardHeader>
                    </Card>

                    <Card className="bg-gradient-to-br from-orange-50 to-orange-100/50 border-2 border-orange-200 shadow-sm card-hover">
                      <CardHeader className="text-center py-3">
                        <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-orange-500 mb-2">
                          <Shield className="h-5 w-5 text-white" />
                        </div>
                        <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                          Garantia de Qualidade
                        </h3>
                        <p className="text-[10px] text-zinc-600">
                          Produtos testados e aprovados
                        </p>
                      </CardHeader>
                    </Card>
                  </div>

                  {/* Prova Social - Em linha horizontal, mais compacta */}
                  {products.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6 bg-white rounded-xl p-4 border-2 border-zinc-200 shadow-sm">
                      <div className="text-center">
                        <div className="flex items-center justify-center gap-1 mb-1">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              className="h-4 w-4 fill-orange-400 text-orange-400"
                            />
                          ))}
                        </div>
                        <p className="text-xs text-zinc-600">Avaliação média</p>
                        <p className="text-base font-bold text-zinc-900">
                          4.9/5.0
                        </p>
                      </div>
                      <div className="text-center">
                        <p className="text-2xl font-bold text-orange-500 mb-1">
                          +100
                        </p>
                        <p className="text-xs text-zinc-600">
                          Clientes atendidos
                        </p>
                      </div>
                      <div className="text-center">
                        <div className="flex items-center justify-center gap-2 mb-1">
                          <Lock className="h-4 w-4 text-blue-600" />
                          <span className="text-base font-bold text-zinc-900">
                            Stripe
                          </span>
                        </div>
                        <p className="text-xs text-zinc-600">
                          Pagamento seguro
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Ícones de Segurança - Em linha horizontal, mais compactos */}
                  {products.length > 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-zinc-600">
                      <div className="flex items-center gap-1.5">
                        <Lock className="h-3.5 w-3.5 text-blue-600" />
                        <span>Checkout Seguro</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Shield className="h-3.5 w-3.5 text-blue-600" />
                        <span>SSL Certificado</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />
                        <span>Compra Protegida</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <BadgeCheck className="h-3.5 w-3.5 text-blue-600" />
                        <span>Google Seguro</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <CreditCard className="h-3.5 w-3.5 text-blue-600" />
                        <span>Stripe</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
                        <span>Devolução Garantida</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                        <span>LGPD</span>
                      </div>
                    </div>
                  )}
                </Container>
              </Section>
            </div>
          </div>
        ) : (
          <Section className="!bg-transparent">
            <Container size="2xl">
              <div className="text-center py-20">
                <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-zinc-100 mb-6">
                  <Package className="h-12 w-12 text-zinc-400" />
                </div>
                <h3 className="text-2xl font-bold text-zinc-900 mb-3">
                  {errorMessage?.includes("Timeout") ||
                  errorMessage?.includes("não foi possível conectar")
                    ? "Servidor temporariamente indisponível"
                    : errorMessage?.includes("não configurada")
                      ? "Loja em configuração"
                      : "Nenhum produto disponível"}
                </h3>
                <p className="text-zinc-600 mb-8 max-w-md mx-auto">
                  {errorMessage?.includes("Timeout") ||
                  errorMessage?.includes("não foi possível conectar")
                    ? "O servidor da loja está temporariamente indisponível. Por favor, tente novamente em alguns instantes."
                    : errorMessage?.includes("não configurada")
                      ? "A loja está sendo configurada. Em breve teremos produtos disponíveis!"
                      : "Estamos trabalhando para trazer os melhores produtos para você. Em breve teremos novidades!"}
                </p>
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  <Button variant="gradient" size="lg" asChild>
                    <Link href="/#contato">Entre em Contato</Link>
                  </Button>
                  {errorMessage?.includes("Timeout") ||
                  errorMessage?.includes("não foi possível conectar") ? (
                    <Button
                      variant="outline"
                      size="lg"
                      asChild
                      className="border-zinc-600 text-white hover:bg-zinc-800"
                    >
                      <Link href="/loja">Tentar Novamente</Link>
                    </Button>
                  ) : null}
                </div>
              </div>
            </Container>
          </Section>
        )}
      </ProductsProvider>

      {/* Captura de Lead */}
      <LeadCapture />
    </div>
  );
}
