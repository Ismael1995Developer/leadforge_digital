import { notFound } from "next/navigation";
import {
  getWooCommerceProductBySlug,
  getWooCommerceProductVariations,
  getWooCommerceProducts,
} from "@/lib/woocommerce";
import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import {
  CheckCircle2,
  Truck,
  Shield,
  Lock,
  Package,
  Star,
  ArrowLeft,
  TrendingUp,
  Award,
  Info,
} from "lucide-react";
import Link from "next/link";
import { ShippingCalculator } from "./components/ShippingCalculator";
import { ProductVariations } from "./components/ProductVariations";
import { BuyButton } from "./components/BuyButton";
import { QuantitySelector } from "./components/QuantitySelector";
import { ProductImageWrapper } from "./components/ProductImageWrapper";
import { ProductReviews } from "./components/ProductReviews";
import { RelatedProducts } from "./components/RelatedProducts";
import { Button } from "@/components/ui/Button";
import {
  generateProductMetadata,
  generateProductSchema,
  generateBreadcrumbSchema,
} from "@/lib/ecommerce-seo";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await getWooCommerceProductBySlug(slug);

  if (!product) {
    return {
      title: `Produto não encontrado | Loja`,
      description: `Produto não encontrado`,
    };
  }

  return generateProductMetadata(product);
}

export default async function ProdutoPage({ params }: PageProps) {
  const { slug } = await params;
  const product = await getWooCommerceProductBySlug(slug);

  if (!product) {
    notFound();
  }

  // Buscar variações do produto
  const variations = await getWooCommerceProductVariations(product.id);

  // Buscar produtos relacionados (mesma categoria ou tags similares)
  let relatedProducts: Awaited<ReturnType<typeof getWooCommerceProducts>> = [];

  try {
    // Buscar produtos da mesma categoria
    if (product.categories && product.categories.length > 0) {
      relatedProducts = await getWooCommerceProducts({
        category: product.categories[0].id,
        perPage: 20, // Máximo de produtos relacionados
        status: "publish",
        orderby: "popularity",
        order: "desc",
      });
    }

    // Se não encontrou produtos suficientes, buscar por outras categorias
    if (
      relatedProducts.length < 10 &&
      product.categories &&
      product.categories.length > 1
    ) {
      const additionalProducts = await getWooCommerceProducts({
        category: product.categories[1].id,
        perPage: 10,
        status: "publish",
        orderby: "popularity",
        order: "desc",
      });

      // Combinar sem duplicatas
      const existingIds = new Set(relatedProducts.map((p) => p.id));
      const newProducts = additionalProducts.filter(
        (p) => !existingIds.has(p.id),
      );
      relatedProducts = [...relatedProducts, ...newProducts];
    }

    // Limitar a 20 produtos
    relatedProducts = relatedProducts.slice(0, 20);
  } catch (error) {
    console.error("Erro ao buscar produtos relacionados:", error);
  }

  const price = parseFloat(product.sale_price || product.price || "0");
  const regularPrice = product.regular_price
    ? parseFloat(product.regular_price)
    : null;

  // Verificar se o preço é válido
  const isValidPrice = !isNaN(price) && price > 0;
  const isValidRegularPrice =
    regularPrice !== null && !isNaN(regularPrice) && regularPrice > 0;

  const isOnSale = Boolean(
    product.on_sale &&
      product.sale_price &&
      isValidPrice &&
      isValidRegularPrice,
  );
  const discountPercent =
    isOnSale && isValidRegularPrice && isValidPrice
      ? Math.round(((regularPrice - price) / regularPrice) * 100)
      : 0;
  const installmentValue = isValidPrice ? price / 12 : 0;

  // Extrair informações adicionais do meta_data
  const getMetaValue = (key: string): string | null => {
    const meta = product.meta_data?.find((m) => m.key === key);
    return meta ? String(meta.value) : null;
  };

  // Informações de vendas e avaliações (pode vir do meta_data ou ser calculado)
  const totalSales =
    getMetaValue("total_sales") || getMetaValue("_total_sales") || "0";
  const ratingCount =
    getMetaValue("rating_count") || getMetaValue("_rating_count") || "0";
  const averageRating = parseFloat(
    getMetaValue("average_rating") || getMetaValue("_average_rating") || "4.9",
  );

  // Verificar se é mais vendido
  const isBestseller =
    product.tags?.some(
      (tag) =>
        tag.name.toLowerCase().includes("mais vendido") ||
        tag.name.toLowerCase().includes("bestseller"),
    ) || getMetaValue("_is_bestseller") === "yes";

  // Atributos do produto para exibir
  const productAttributes = product.attributes || [];

  // Verificar se tem frete grátis no meta_data
  const hasFreeShipping =
    getMetaValue("free_shipping") === "yes" ||
    getMetaValue("frete_gratis") === "yes" ||
    getMetaValue("_free_shipping") === "yes" ||
    getMetaValue("_frete_gratis") === "yes";

  // Verificar se algum atributo já está sendo usado nas variações
  const attributesUsedInVariations =
    variations.length > 0
      ? new Set(
          variations.flatMap((v) =>
            v.attributes.map((a) => a.name.toLowerCase()),
          ),
        )
      : new Set();

  // Separar atributos que são variações (já usados) dos que são apenas informações
  const variationAttributes = productAttributes.filter((attr) =>
    attributesUsedInVariations.has(attr.name.toLowerCase()),
  );
  const infoAttributes = productAttributes.filter(
    (attr) => !attributesUsedInVariations.has(attr.name.toLowerCase()),
  );

  // Extrair mais informações do meta_data
  const dimensions = {
    length: getMetaValue("_length") || getMetaValue("length"),
    width: getMetaValue("_width") || getMetaValue("width"),
    height: getMetaValue("_height") || getMetaValue("height"),
  };

  const weight = getMetaValue("_weight") || getMetaValue("weight");
  const warranty =
    getMetaValue("warranty") ||
    getMetaValue("garantia") ||
    getMetaValue("_warranty") ||
    getMetaValue("warranty_period");
  const warrantyText = warranty
    ? `Garantia de ${warranty}`
    : getMetaValue("warranty_text") || "Garantia de 12 meses"; // Fallback se não houver
  const manufacturer =
    getMetaValue("manufacturer") ||
    getMetaValue("fabricante") ||
    getMetaValue("_manufacturer");
  const model =
    getMetaValue("model") || getMetaValue("modelo") || getMetaValue("_model");
  const material = getMetaValue("material") || getMetaValue("_material");
  const color =
    getMetaValue("color") || getMetaValue("cor") || getMetaValue("_color");
  const brand =
    getMetaValue("brand") || getMetaValue("marca") || getMetaValue("_brand");

  // Informações de envio e entrega (dinâmicas do WordPress)
  const deliveryTime =
    getMetaValue("delivery_time") ||
    getMetaValue("prazo_entrega") ||
    getMetaValue("_delivery_time") ||
    "3-27 dias úteis";
  const shippingCarriers =
    getMetaValue("shipping_carriers") ||
    getMetaValue("transportadoras") ||
    getMetaValue("_shipping_carriers") ||
    "Correios / J&T Express";
  const fastDelivery =
    getMetaValue("fast_delivery") ||
    getMetaValue("entrega_rapida") ||
    getMetaValue("_fast_delivery");
  const deliveryText =
    fastDelivery === "yes"
      ? "Entrega rápida"
      : fastDelivery || "Entrega rápida";

  // Informações de segurança (pode vir do meta_data ou ser padrão)
  const secureCheckout =
    getMetaValue("secure_checkout") ||
    getMetaValue("checkout_seguro") ||
    getMetaValue("_secure_checkout");
  const sslProtected =
    getMetaValue("ssl_protected") ||
    getMetaValue("ssl_protegido") ||
    getMetaValue("_ssl_protected");
  const protectedPurchase =
    getMetaValue("protected_purchase") ||
    getMetaValue("compra_protegida") ||
    getMetaValue("_protected_purchase");

  const virtual = getMetaValue("_virtual") === "yes";
  const downloadable = getMetaValue("_downloadable") === "yes";

  // Data de criação e modificação
  const dateCreated = product.date_created
    ? new Date(product.date_created).toLocaleDateString("pt-BR")
    : null;
  const dateModified = product.date_modified
    ? new Date(product.date_modified).toLocaleDateString("pt-BR")
    : null;

  // Extrair benefícios da descrição (bullet points)
  const benefits = product.description
    ? product.description
        .replace(/<[^>]*>/g, "")
        .split("\n")
        .filter(
          (line) =>
            line.trim().startsWith("-") ||
            line.trim().startsWith("•") ||
            line.trim().startsWith("*"),
        )
        .map((line) => line.trim().replace(/^[-•*]\s*/, ""))
        .filter((line) => line.length > 0)
        .slice(0, 6)
    : [];

  // Schema.org completo para SEO
  const productSchema = generateProductSchema(product);

  // Breadcrumbs para SEO
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: "Início", url: "https://ismael-correia.dev" },
    { name: "Loja", url: "https://ismael-correia.dev/loja" },
    ...(product.categories?.length > 0
      ? [
          {
            name: product.categories[0].name,
            url: `https://ismael-correia.dev/loja?categoria=${product.categories[0].slug}`,
          },
        ]
      : []),
    { name: product.name, url: product.permalink },
  ]);

  return (
    <div className="min-h-screen bg-white">
      {/* Schema.org JSON-LD */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
      <Section className="!bg-transparent pb-20 lg:pb-12">
        <Container>
          <div className="max-w-7xl mx-auto">
            {/* Botão Voltar */}
            <div className="mb-4">
              <Button variant="outline" asChild>
                <Link href="/loja">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Voltar para Loja
                </Link>
              </Button>
            </div>

            {/* Breadcrumb */}
            <nav className="mb-6 text-sm text-zinc-600 flex items-center gap-2 flex-wrap">
              <Link
                href="/"
                className="hover:text-orange-500 transition-colors"
              >
                Início
              </Link>
              <span>/</span>
              <Link
                href="/loja"
                className="hover:text-orange-500 transition-colors"
              >
                Produtos
              </Link>
              {product.categories && product.categories.length > 0 && (
                <>
                  <span>/</span>
                  <Link
                    href={`/loja?categoria=${product.categories[0].slug}`}
                    className="hover:text-orange-500 transition-colors"
                  >
                    {product.categories[0].name}
                  </Link>
                </>
              )}
              <span>/</span>
              <span className="text-zinc-900 font-medium">{product.name}</span>
            </nav>

            {/* Layout Principal: Galeria + Informações */}
            <div className="grid lg:grid-cols-12 gap-6 lg:gap-8 mb-12">
              {/* Componente Cliente para Galeria e Atributos */}
              <ProductImageWrapper
                images={product.images || []}
                productName={product.name}
                variationAttributes={variationAttributes}
                variations={variations}
                productId={product.id}
                isOnSale={isOnSale}
                discountPercent={discountPercent}
                isBestseller={isBestseller}
              />

              {/* Informações do Produto (Direita) */}
              <div className="lg:col-span-7 space-y-4">
                {/* Banner Promocional - Só aparece se tiver frete grátis */}
                {hasFreeShipping && (
                  <div className="bg-gradient-to-r from-red-600 to-orange-600 text-white p-3 rounded-lg shadow-lg">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-300" />
                      <span className="text-xs font-semibold">
                        Frete grátis
                      </span>
                    </div>
                  </div>
                )}

                {/* Categoria - Estilo mais elegante */}
                {product.categories && product.categories.length > 0 && (
                  <div className="mb-2">
                    <span className="inline-block text-xs text-orange-600 font-bold uppercase tracking-wide bg-gradient-to-r from-orange-50 to-orange-100 px-3 py-1 rounded-full border border-orange-200 shadow-sm">
                      {product.categories[0].name}
                    </span>
                  </div>
                )}

                {/* Título Completo - Tipografia Elegante e Moderna */}
                <h1
                  className="text-xl sm:text-2xl lg:text-3xl font-bold text-zinc-900 leading-relaxed mb-3 tracking-tight break-words"
                  style={{
                    fontFamily: "var(--font-playfair), serif",
                    fontWeight: 700,
                    letterSpacing: "-0.01em",
                    wordBreak: "break-word",
                    hyphens: "auto",
                  }}
                >
                  {product.name}
                </h1>

                {/* Vendas e Avaliações - Layout Melhorado */}
                <div className="flex items-center gap-3 flex-wrap mb-4">
                  {totalSales !== "0" && (
                    <div className="flex items-center gap-2 text-zinc-700 bg-zinc-50 px-2 py-1 rounded-lg">
                      <TrendingUp className="h-3 w-3 text-orange-500" />
                      <span className="text-xs font-semibold">
                        {parseInt(totalSales).toLocaleString("pt-BR")} vendidos
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 bg-gradient-to-r from-yellow-50 to-orange-50 px-3 py-1.5 rounded-lg border border-orange-200">
                    <div className="flex items-center gap-0.5">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`h-3 w-3 ${
                            i < Math.floor(averageRating)
                              ? "fill-yellow-400 text-yellow-400"
                              : "fill-zinc-300 text-zinc-300"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-sm font-bold text-zinc-900">
                      {averageRating.toFixed(1)}
                    </span>
                    {ratingCount !== "0" && (
                      <>
                        <span className="text-zinc-400">•</span>
                        <span className="text-xs text-zinc-600 font-medium">
                          {parseInt(ratingCount).toLocaleString("pt-BR")}{" "}
                          avaliações
                        </span>
                      </>
                    )}
                  </div>
                  {isBestseller && (
                    <div className="flex items-center gap-1 bg-gradient-to-r from-purple-500 to-purple-600 text-white px-3 py-1 rounded-full text-xs font-bold shadow-lg">
                      <Award className="h-3 w-3" />
                      #2 MAIS BEM AVALIADO
                    </div>
                  )}
                </div>

                {/* Preço - Layout Mais Moderno */}
                <div className="space-y-3 p-4 bg-gradient-to-br from-orange-50 via-white to-orange-50/50 rounded-xl border border-orange-200 shadow-lg">
                  {isValidPrice ? (
                    <>
                      <div className="flex items-baseline gap-3 flex-wrap">
                        {isOnSale && isValidRegularPrice && (
                          <span className="text-lg text-zinc-400 line-through font-semibold">
                            R${" "}
                            {regularPrice.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        )}
                        <div className="flex items-baseline gap-1 flex-wrap">
                          <span className="text-xl font-bold text-zinc-600">
                            R$
                          </span>
                          <span
                            className="text-3xl lg:text-4xl font-black text-orange-600 tracking-tight break-words"
                            style={{
                              fontFamily: "var(--font-inter), sans-serif",
                              fontWeight: 900,
                              letterSpacing: "-0.02em",
                              wordBreak: "break-word",
                            }}
                          >
                            {price
                              .toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })
                              .replace(",", ",")}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-zinc-600 font-semibold break-words">
                        ou{" "}
                        <span className="text-sm font-bold text-orange-600">
                          12x de R${" "}
                          {installmentValue.toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>{" "}
                        <span className="text-xs text-green-600 font-bold">
                          sem juros
                        </span>
                      </p>
                      {isOnSale && isValidRegularPrice && (
                        <div className="mt-2 pt-2 border-t border-orange-200">
                          <p className="text-xs text-orange-600 font-bold flex items-center gap-1">
                            <TrendingUp className="h-3 w-3" />
                            Economize R${" "}
                            {(regularPrice - price).toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </p>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-center py-2">
                      <span className="text-base font-semibold text-zinc-500">
                        Produto sem venda
                      </span>
                    </div>
                  )}
                </div>

                {/* Descrição Curta - Ao lado da imagem */}
                {(product.short_description || product.description) && (
                  <div className="bg-gradient-to-br from-white via-orange-50/20 to-white rounded-xl border border-orange-200 shadow-sm overflow-hidden">
                    <div className="p-4">
                      <div
                        className="prose prose-sm prose-slate max-w-none text-zinc-700 break-words
                          prose-headings:text-zinc-900 prose-headings:font-bold prose-headings:text-xs prose-headings:mb-2 prose-headings:mt-3 prose-headings:break-words
                          prose-headings:first:mt-0
                          prose-a:text-orange-600 prose-a:font-semibold prose-a:no-underline hover:prose-a:underline prose-a:break-words
                          prose-strong:text-zinc-900 prose-strong:font-bold
                          prose-p:leading-relaxed prose-p:text-xs sm:prose-p:text-sm prose-p:mb-2 prose-p:text-zinc-700 prose-p:break-words
                          prose-ul:space-y-1 prose-ul:pl-4 prose-ul:list-disc prose-ul:marker:text-orange-500 prose-ul:text-xs sm:prose-ul:text-sm
                          prose-ol:space-y-1 prose-ol:pl-4 prose-ol:list-decimal prose-ol:marker:text-orange-500 prose-ol:text-xs sm:prose-ol:text-sm
                          prose-li:text-zinc-700 prose-li:leading-relaxed prose-li:text-xs sm:prose-li:text-sm prose-li:break-words
                          prose-img:rounded-lg prose-img:shadow-md prose-img:my-3 prose-img:w-full prose-img:h-auto
                          prose-blockquote:border-l-2 prose-blockquote:border-orange-500 prose-blockquote:pl-3 prose-blockquote:italic prose-blockquote:text-zinc-600 prose-blockquote:bg-orange-50 prose-blockquote:py-2 prose-blockquote:rounded-r prose-blockquote:break-words prose-blockquote:text-xs sm:prose-blockquote:text-sm
                          prose-code:text-orange-600 prose-code:bg-orange-50 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:font-mono prose-code:text-xs prose-code:break-all
                          prose-pre:bg-zinc-900 prose-pre:text-zinc-100 prose-pre:rounded-lg prose-pre:p-2 prose-pre:break-words prose-pre:overflow-x-auto prose-pre:text-xs
                          prose-hr:border-orange-200 prose-hr:my-3"
                        dangerouslySetInnerHTML={{
                          __html:
                            product.short_description ||
                            (product.description &&
                            product.description.length > 300
                              ? product.description.substring(0, 300) + "..."
                              : product.description),
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Benefícios - Layout em Grid Moderno */}
                {benefits.length > 0 && (
                  <div className="bg-gradient-to-br from-green-50 via-white to-green-50/30 rounded-xl border border-green-200 shadow-lg overflow-hidden">
                    <div className="bg-gradient-to-r from-green-500 to-green-600 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm">
                          <CheckCircle2 className="h-4 w-4 text-white" />
                        </div>
                        <h3 className="text-sm font-bold text-white uppercase tracking-wide">
                          Principais Benefícios
                        </h3>
                      </div>
                    </div>
                    <div className="p-4 lg:p-6">
                      <div className="grid sm:grid-cols-2 gap-3">
                        {benefits.map((benefit, index) => (
                          <div
                            key={index}
                            className="flex items-start gap-2 bg-white rounded-lg p-3 border border-green-100 hover:border-green-300 hover:shadow-md transition-all"
                          >
                            <div className="flex-shrink-0 w-6 h-6 bg-gradient-to-br from-green-500 to-green-600 rounded-lg flex items-center justify-center">
                              <CheckCircle2 className="h-3 w-3 text-white" />
                            </div>
                            <span className="text-xs text-zinc-700 font-medium leading-relaxed">
                              {benefit}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Atributos Informativos - Cards Modernos */}
                {infoAttributes.length > 0 && (
                  <div className="bg-gradient-to-br from-blue-50 via-white to-blue-50/30 rounded-xl border border-blue-200 shadow-lg overflow-hidden">
                    <div className="bg-gradient-to-r from-blue-500 to-blue-600 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm">
                          <Package className="h-4 w-4 text-white" />
                        </div>
                        <h3 className="text-sm font-bold text-white uppercase tracking-wide">
                          Especificações
                        </h3>
                      </div>
                    </div>
                    <div className="p-4 lg:p-6">
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {infoAttributes.map((attr) => (
                          <div
                            key={attr.id}
                            className="bg-white rounded-lg p-3 border border-blue-100 hover:border-blue-300 hover:shadow-md transition-all"
                          >
                            <label className="block text-xs font-bold text-zinc-900 mb-2 flex items-center gap-2">
                              <div className="w-1.5 h-1.5 bg-blue-500 rounded-full"></div>
                              {attr.name}
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                              {attr.options.map((option, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-1 bg-gradient-to-r from-blue-50 to-blue-100 text-blue-700 rounded text-xs font-medium border border-blue-200"
                                >
                                  {option}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Variações do Produto - Só mostrar se não tiver atributos de variação (atributos são mostrados no AttributeSelector) */}
                {variationAttributes.length === 0 && variations.length > 0 && (
                  <div className="space-y-4">
                    <h3 className="text-lg font-semibold text-zinc-900">
                      Variações Disponíveis
                    </h3>
                    <ProductVariations
                      variations={variations}
                      productId={product.id}
                    />
                  </div>
                )}

                {/* Quantidade - Agora com design melhorado */}
                <QuantitySelector
                  min={1}
                  max={product.stock_quantity || 999}
                  defaultValue={1}
                  stockQuantity={product.stock_quantity}
                  showStockInfo={true}
                />

                {/* Informações de Frete - Card Moderno */}
                <div className="bg-gradient-to-br from-cyan-50 via-white to-cyan-50/30 rounded-2xl border-2 border-cyan-200 shadow-lg overflow-hidden">
                  <div className="bg-gradient-to-r from-cyan-500 to-cyan-600 px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm">
                        <Truck className="h-6 w-6 text-white" />
                      </div>
                      <h3 className="text-lg font-bold text-white uppercase tracking-wide">
                        Informações de Entrega
                      </h3>
                    </div>
                  </div>
                  <div className="p-6 lg:p-8 space-y-4">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="flex items-start gap-3 bg-white rounded-xl p-4 border border-cyan-100">
                        <div className="flex-shrink-0 w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-600 rounded-lg flex items-center justify-center">
                          <Package className="h-5 w-5 text-white" />
                        </div>
                        <div>
                          <p className="font-bold text-zinc-900 mb-1">
                            Prazo de Entrega
                          </p>
                          <p className="text-sm text-zinc-600">
                            {deliveryTime}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-3 bg-white rounded-xl p-4 border border-cyan-100">
                        <div className="flex-shrink-0 w-10 h-10 bg-gradient-to-br from-purple-500 to-purple-600 rounded-lg flex items-center justify-center">
                          <Truck className="h-5 w-5 text-white" />
                        </div>
                        <div>
                          <p className="font-bold text-zinc-900 mb-1">
                            Transportadoras
                          </p>
                          <p className="text-sm text-zinc-600">
                            {shippingCarriers}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Calculadora de Frete */}
                    <ShippingCalculator productId={product.id} />
                  </div>
                </div>

                {/* Botões de Ação - Apenas se não houver variações (variações têm seu próprio botão) */}
                {variations.length === 0 && (
                  <>
                    <div className="flex flex-col sm:flex-row gap-4 pt-4">
                      <BuyButton
                        productId={product.id}
                        className="flex-1 text-lg"
                        disabled={
                          product.stock_status === "outofstock" || !isValidPrice
                        }
                      >
                        {product.stock_status === "outofstock"
                          ? "Indisponível"
                          : !isValidPrice
                            ? "Produto sem venda"
                            : "Comprar Agora"}
                      </BuyButton>
                    </div>

                    {/* Botão Fixo Mobile */}
                    <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-zinc-200 shadow-lg z-50 p-4">
                      <BuyButton
                        productId={product.id}
                        className="w-full"
                        disabled={
                          product.stock_status === "outofstock" || !isValidPrice
                        }
                      >
                        {product.stock_status === "outofstock"
                          ? "Indisponível"
                          : !isValidPrice
                            ? "Produto sem venda"
                            : "Comprar Agora"}
                      </BuyButton>
                    </div>
                  </>
                )}

                {/* Tags do Produto */}
                {product.tags && product.tags.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 mb-2">
                      Tags:
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {product.tags.map((tag) => (
                        <span
                          key={tag.id}
                          className="px-3 py-1 bg-zinc-100 text-zinc-700 rounded-full text-xs font-medium"
                        >
                          {tag.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Garantias e Segurança - Dinâmico do WordPress */}
                <div className="grid grid-cols-2 gap-4 pt-4 border-t border-zinc-200">
                  {secureCheckout !== "no" && (
                    <div className="flex items-center gap-2 text-sm text-zinc-600">
                      <Lock className="h-4 w-4 text-blue-600" />
                      <span>{secureCheckout || "Checkout Seguro"}</span>
                    </div>
                  )}
                  {sslProtected !== "no" && (
                    <div className="flex items-center gap-2 text-sm text-zinc-600">
                      <Shield className="h-4 w-4 text-blue-600" />
                      <span>{sslProtected || "SSL Protegido"}</span>
                    </div>
                  )}
                  {deliveryText && (
                    <div className="flex items-center gap-2 text-sm text-zinc-600">
                      <Truck className="h-4 w-4 text-blue-600" />
                      <span>{deliveryText}</span>
                    </div>
                  )}
                  {protectedPurchase !== "no" && (
                    <div className="flex items-center gap-2 text-sm text-zinc-600">
                      <CheckCircle2 className="h-4 w-4 text-blue-600" />
                      <span>{protectedPurchase || "Compra Protegida"}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Descrição Completa e Ficha Técnica - Layout Moderno */}
            {(product.description ||
              product.short_description ||
              (infoAttributes && infoAttributes.length > 0) ||
              dimensions.length ||
              dimensions.width ||
              dimensions.height ||
              weight ||
              warranty ||
              manufacturer ||
              brand ||
              model ||
              material ||
              color) && (
              <div className="space-y-8 mb-12">
                {/* Descrição Completa - Layout Moderno com Header */}
                {product.description && (
                  <div className="bg-gradient-to-br from-white via-orange-50/30 to-white rounded-2xl border-2 border-orange-100 shadow-xl overflow-hidden">
                    <div className="bg-gradient-to-r from-orange-500 via-orange-600 to-orange-700 px-6 py-4">
                      <h2
                        className="text-xl sm:text-2xl font-bold text-white flex items-center gap-3 break-words"
                        style={{
                          fontFamily: "var(--font-playfair), serif",
                          letterSpacing: "-0.01em",
                          wordBreak: "break-word",
                        }}
                      >
                        <Package className="h-5 w-5 sm:h-6 sm:w-6" />
                        Sobre o Produto
                      </h2>
                    </div>
                    <div className="p-4 sm:p-6 lg:p-8">
                      <div
                        className="prose prose-sm sm:prose-base prose-slate max-w-none text-zinc-700 break-words
                              prose-headings:text-zinc-900 prose-headings:font-bold prose-headings:tracking-tight prose-headings:mb-3 prose-headings:mt-6 prose-headings:break-words
                              prose-headings:first:mt-0
                              prose-h1:text-xl sm:prose-h1:text-2xl prose-h2:text-lg sm:prose-h2:text-xl prose-h3:text-base sm:prose-h3:text-lg
                              prose-a:text-orange-600 prose-a:font-semibold prose-a:no-underline hover:prose-a:underline prose-a:break-words
                              prose-strong:text-zinc-900 prose-strong:font-bold
                              prose-p:leading-relaxed prose-p:text-xs sm:prose-p:text-sm prose-p:mb-4 prose-p:text-zinc-700 prose-p:break-words
                              prose-ul:space-y-1 prose-ul:pl-5 prose-ul:list-disc prose-ul:marker:text-orange-500 prose-ul:marker:font-bold prose-ul:text-xs sm:prose-ul:text-sm
                              prose-ol:space-y-1 prose-ol:pl-5 prose-ol:list-decimal prose-ol:marker:text-orange-500 prose-ol:marker:font-bold prose-ol:text-xs sm:prose-ol:text-sm
                              prose-li:text-zinc-700 prose-li:leading-relaxed prose-li:text-xs sm:prose-li:text-sm prose-li:break-words
                              prose-img:rounded-xl prose-img:shadow-lg prose-img:my-4 prose-img:w-full prose-img:h-auto
                              prose-blockquote:border-l-3 prose-blockquote:border-orange-500 prose-blockquote:pl-3 sm:prose-blockquote:pl-4 prose-blockquote:italic prose-blockquote:text-zinc-600 prose-blockquote:bg-orange-50 prose-blockquote:py-2 sm:prose-blockquote:py-3 prose-blockquote:rounded-r prose-blockquote:break-words prose-blockquote:text-xs sm:prose-blockquote:text-sm
                              prose-code:text-orange-600 prose-code:bg-orange-50 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:font-mono prose-code:text-xs prose-code:break-all
                              prose-pre:bg-zinc-900 prose-pre:text-zinc-100 prose-pre:rounded-lg prose-pre:p-3 prose-pre:break-words prose-pre:overflow-x-auto prose-pre:text-xs
                              prose-hr:border-orange-200 prose-hr:my-4"
                        dangerouslySetInnerHTML={{
                          __html: product.description,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Ficha Técnica - Layout Moderno em Grid */}
                {infoAttributes && infoAttributes.length > 0 && (
                  <div className="bg-gradient-to-br from-white via-zinc-50 to-white rounded-2xl border-2 border-zinc-200 shadow-xl overflow-hidden">
                    <div className="bg-gradient-to-r from-zinc-700 to-zinc-800 px-6 py-4">
                      <h2 className="text-2xl font-bold text-white flex items-center gap-3">
                        <Shield className="h-6 w-6" />
                        Ficha Técnica
                      </h2>
                    </div>
                    <div className="p-6 sm:p-8 lg:p-10">
                      <div className="grid md:grid-cols-2 gap-6">
                        {infoAttributes.map((attr) => (
                          <div
                            key={attr.id}
                            className="bg-white rounded-xl p-5 border border-zinc-200 hover:border-orange-300 hover:shadow-md transition-all"
                          >
                            <dt className="text-sm font-bold text-zinc-900 mb-3 flex items-center gap-2">
                              <div className="w-2 h-2 bg-orange-500 rounded-full"></div>
                              {attr.name}
                            </dt>
                            <dd className="text-sm text-zinc-700">
                              {attr.options && attr.options.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                  {attr.options.map((option, idx) => (
                                    <span
                                      key={idx}
                                      className="px-3 py-1.5 bg-gradient-to-r from-orange-50 to-orange-100 text-orange-700 rounded-lg text-sm font-medium border border-orange-200"
                                    >
                                      {option}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-zinc-500 italic">
                                  Não especificado
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Informações Detalhadas - Layout em Cards Modernos */}
                {(dimensions.length ||
                  dimensions.width ||
                  dimensions.height ||
                  weight ||
                  warranty ||
                  manufacturer ||
                  brand ||
                  model ||
                  material ||
                  color) && (
                  <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {/* Dimensões */}
                    {(dimensions.length ||
                      dimensions.width ||
                      dimensions.height) && (
                      <div className="bg-gradient-to-br from-blue-50 to-blue-100/50 rounded-xl p-6 border-2 border-blue-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-blue-500 rounded-lg flex items-center justify-center">
                            <Package className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Dimensões
                          </h3>
                        </div>
                        <div className="space-y-2 text-sm">
                          {dimensions.length && (
                            <div className="flex justify-between">
                              <span className="text-zinc-600">
                                Comprimento:
                              </span>
                              <span className="font-semibold text-zinc-900">
                                {dimensions.length} cm
                              </span>
                            </div>
                          )}
                          {dimensions.width && (
                            <div className="flex justify-between">
                              <span className="text-zinc-600">Largura:</span>
                              <span className="font-semibold text-zinc-900">
                                {dimensions.width} cm
                              </span>
                            </div>
                          )}
                          {dimensions.height && (
                            <div className="flex justify-between">
                              <span className="text-zinc-600">Altura:</span>
                              <span className="font-semibold text-zinc-900">
                                {dimensions.height} cm
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Peso */}
                    {weight && (
                      <div className="bg-gradient-to-br from-purple-50 to-purple-100/50 rounded-xl p-6 border-2 border-purple-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-purple-500 rounded-lg flex items-center justify-center">
                            <TrendingUp className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Peso
                          </h3>
                        </div>
                        <p className="text-2xl font-bold text-zinc-900">
                          {weight} kg
                        </p>
                      </div>
                    )}

                    {/* Garantia */}
                    {warranty && (
                      <div className="bg-gradient-to-br from-green-50 to-green-100/50 rounded-xl p-6 border-2 border-green-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-green-500 rounded-lg flex items-center justify-center">
                            <Shield className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Garantia
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {warrantyText}
                        </p>
                      </div>
                    )}

                    {/* Fabricante */}
                    {manufacturer && (
                      <div className="bg-gradient-to-br from-orange-50 to-orange-100/50 rounded-xl p-6 border-2 border-orange-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-orange-500 rounded-lg flex items-center justify-center">
                            <Package className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Fabricante
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {manufacturer}
                        </p>
                      </div>
                    )}

                    {/* Marca */}
                    {brand && (
                      <div className="bg-gradient-to-br from-pink-50 to-pink-100/50 rounded-xl p-6 border-2 border-pink-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-pink-500 rounded-lg flex items-center justify-center">
                            <Award className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Marca
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {brand}
                        </p>
                      </div>
                    )}

                    {/* Modelo */}
                    {model && (
                      <div className="bg-gradient-to-br from-indigo-50 to-indigo-100/50 rounded-xl p-6 border-2 border-indigo-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-indigo-500 rounded-lg flex items-center justify-center">
                            <Package className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Modelo
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {model}
                        </p>
                      </div>
                    )}

                    {/* Material */}
                    {material && (
                      <div className="bg-gradient-to-br from-amber-50 to-amber-100/50 rounded-xl p-6 border-2 border-amber-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-amber-500 rounded-lg flex items-center justify-center">
                            <Package className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Material
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {material}
                        </p>
                      </div>
                    )}

                    {/* Cor */}
                    {color && (
                      <div className="bg-gradient-to-br from-cyan-50 to-cyan-100/50 rounded-xl p-6 border-2 border-cyan-200">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="w-10 h-10 bg-cyan-500 rounded-lg flex items-center justify-center">
                            <Package className="h-5 w-5 text-white" />
                          </div>
                          <h3 className="text-lg font-bold text-zinc-900">
                            Cor
                          </h3>
                        </div>
                        <p className="text-lg font-semibold text-zinc-900">
                          {color}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Informações do Produto - Card Moderno */}
                <div className="bg-gradient-to-br from-zinc-50 to-white rounded-2xl border-2 border-zinc-200 shadow-xl overflow-hidden">
                  <div className="bg-gradient-to-r from-zinc-700 to-zinc-800 px-6 py-4">
                    <h3 className="text-xl font-bold text-white flex items-center gap-3">
                      <Info className="h-5 w-5" />
                      Informações do Produto
                    </h3>
                  </div>
                  <div className="p-6 sm:p-8">
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                      {product.categories && product.categories.length > 0 && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            Categoria
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            {product.categories.map((c) => c.name).join(", ")}
                          </p>
                        </div>
                      )}
                      {product.sku && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            SKU
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            {product.sku}
                          </p>
                        </div>
                      )}
                      <div className="bg-white rounded-lg p-4 border border-zinc-200">
                        <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                          Estoque
                        </span>
                        <p className="text-base font-bold text-zinc-900 mt-1">
                          {product.stock_status === "instock"
                            ? "Em estoque"
                            : product.stock_status === "outofstock"
                              ? "Indisponível"
                              : "Sob consulta"}
                        </p>
                      </div>
                      {dateCreated && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            Data de Criação
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            {dateCreated}
                          </p>
                        </div>
                      )}
                      {dateModified && dateModified !== dateCreated && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            Última Atualização
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            {dateModified}
                          </p>
                        </div>
                      )}
                      {virtual && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            Tipo
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            Produto Virtual
                          </p>
                        </div>
                      )}
                      {downloadable && (
                        <div className="bg-white rounded-lg p-4 border border-zinc-200">
                          <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wide">
                            Tipo
                          </span>
                          <p className="text-base font-bold text-zinc-900 mt-1">
                            Downloadável
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Avaliações e Comentários - SEMPRE exibir para manter consistência */}
            <ProductReviews
              productId={product.id}
              averageRating={averageRating}
              ratingCount={parseInt(ratingCount)}
            />

            {/* Produtos Relacionados - Vitrine em Miniaturas */}
            {relatedProducts.length > 0 && (
              <RelatedProducts
                products={relatedProducts}
                currentProductId={product.id}
              />
            )}
          </div>
        </Container>
      </Section>
    </div>
  );
}
