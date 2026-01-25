import { notFound } from "next/navigation";
import {
  getWooCommerceProductBySlug,
  getWooCommerceProductVariations,
} from "@/lib/woocommerce";
import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import Image from "next/image";
import {
  CheckCircle2,
  Truck,
  Shield,
  Lock,
  Package,
  Percent,
  Star,
  ArrowLeft,
} from "lucide-react";
import Link from "next/link";
import { ShippingCalculator } from "./components/ShippingCalculator";
import { ProductVariations } from "./components/ProductVariations";
import { BuyButton } from "./components/BuyButton";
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

  const price = parseFloat(product.sale_price || product.price || "0");
  const regularPrice = product.regular_price
    ? parseFloat(product.regular_price)
    : null;

  // Verificar se o preço é válido
  const isValidPrice = !isNaN(price) && price > 0;
  const isValidRegularPrice =
    regularPrice !== null && !isNaN(regularPrice) && regularPrice > 0;

  const isOnSale =
    product.on_sale &&
    product.sale_price &&
    isValidPrice &&
    isValidRegularPrice;
  const discountPercent =
    isOnSale && isValidRegularPrice && isValidPrice
      ? Math.round(((regularPrice - price) / regularPrice) * 100)
      : 0;
  const installmentValue = isValidPrice ? price / 12 : 0;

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
          <div className="max-w-6xl mx-auto">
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

            <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 mb-12">
              {/* Galeria de Imagens */}
              <div className="space-y-4">
                <div className="relative w-full aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-xl overflow-hidden shadow-xl border-2 border-zinc-200">
                  {product.images?.[0]?.src ? (
                    <Image
                      src={product.images[0].src}
                      alt={product.images[0].alt || product.name}
                      fill
                      className="object-cover"
                      sizes="(max-width: 1024px) 100vw, 50vw"
                      unoptimized={true}
                      priority
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Package className="h-24 w-24 text-zinc-400" />
                    </div>
                  )}
                  {isOnSale && discountPercent > 0 && (
                    <div className="absolute top-4 left-4 flex flex-col gap-2 z-10">
                      <div className="flex items-center gap-1 bg-gradient-to-r from-red-600 to-red-700 text-white px-4 py-2 rounded-full text-sm font-bold shadow-xl backdrop-blur-sm border border-red-400/30">
                        <Percent className="h-4 w-4" />
                        {discountPercent}% OFF
                      </div>
                      <div className="bg-gradient-to-r from-amber-600 to-orange-600 text-white px-4 py-2 rounded-full text-sm font-bold shadow-xl text-center backdrop-blur-sm border border-orange-400/30">
                        OFERTA IMPERDÍVEL
                      </div>
                    </div>
                  )}
                </div>

                {/* Miniaturas (se houver mais imagens) */}
                {product.images && product.images.length > 1 && (
                  <div className="grid grid-cols-4 gap-3">
                    {product.images.slice(1, 5).map((image, index) => (
                      <div
                        key={index}
                        className="relative aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-lg overflow-hidden border-2 border-zinc-200 shadow-md hover:shadow-lg transition-all duration-200 cursor-pointer hover:border-orange-400"
                      >
                        <Image
                          src={image.src}
                          alt={
                            image.alt || `${product.name} - Imagem ${index + 2}`
                          }
                          fill
                          className="object-cover"
                          sizes="(max-width: 1024px) 25vw, 12.5vw"
                          unoptimized={true}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Informações do Produto */}
              <div className="space-y-6">
                {product.categories && product.categories.length > 0 && (
                  <span className="inline-block text-sm text-orange-600 font-semibold uppercase tracking-wide">
                    {product.categories[0].name}
                  </span>
                )}

                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-zinc-900 leading-tight">
                  {product.name}
                </h1>

                {/* Avaliação */}
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1">
                    {[...Array(5)].map((_, i) => (
                      <Star
                        key={i}
                        className="h-5 w-5 fill-orange-500 text-orange-500"
                      />
                    ))}
                  </div>
                  <span className="text-base text-zinc-800 font-semibold">
                    (4.9/5.0)
                  </span>
                  <span className="text-zinc-400">•</span>
                  <span className="text-base text-zinc-700 font-medium">
                    12 avaliações
                  </span>
                </div>

                {/* Preço */}
                <div className="space-y-3 p-6 bg-gradient-to-br from-orange-50 to-orange-100 rounded-xl border-2 border-orange-200">
                  {isValidPrice ? (
                    <>
                      <div className="flex items-baseline gap-3 flex-wrap">
                        {isOnSale && isValidRegularPrice && (
                          <span className="text-xl text-zinc-500 line-through font-semibold">
                            R${" "}
                            {regularPrice.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        )}
                        <span className="text-4xl lg:text-5xl font-extrabold text-orange-600">
                          R${" "}
                          {price.toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                      <p className="text-base text-zinc-800 font-semibold">
                        ou 12x de R${" "}
                        {installmentValue.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{" "}
                        <span className="text-orange-600 font-bold">
                          sem juros
                        </span>
                      </p>
                      {isOnSale && isValidRegularPrice && (
                        <p className="text-sm text-orange-600 font-bold">
                          Economize R${" "}
                          {(regularPrice - price).toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="text-center py-4">
                      <span className="text-2xl font-semibold text-zinc-500">
                        Produto sem venda
                      </span>
                    </div>
                  )}
                </div>

                {/* Resumo do Produto - Melhorado */}
                {(product.short_description || product.description) && (
                  <div className="bg-gradient-to-r from-orange-50 to-orange-100/50 border-l-4 border-orange-500 p-4 rounded-r-lg">
                    <h3 className="text-sm font-bold text-orange-700 uppercase mb-2">
                      Resumo
                    </h3>
                    <div
                      className="text-zinc-700 prose prose-sm max-w-none"
                      dangerouslySetInnerHTML={{
                        __html:
                          product.short_description ||
                          (product.description.length > 300
                            ? product.description.substring(0, 300) + "..."
                            : product.description),
                      }}
                    />
                  </div>
                )}

                {/* Benefícios */}
                {benefits.length > 0 && (
                  <div>
                    <h3 className="text-lg font-semibold text-zinc-900 mb-3">
                      Benefícios
                    </h3>
                    <ul className="space-y-2">
                      {benefits.map((benefit, index) => (
                        <li
                          key={index}
                          className="flex items-start gap-2 text-zinc-700"
                        >
                          <CheckCircle2 className="h-5 w-5 text-orange-500 flex-shrink-0 mt-0.5" />
                          <span>{benefit}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Variações do Produto - Sempre mostrar seção */}
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold text-zinc-900">
                    Variações Disponíveis
                  </h3>
                  {variations.length > 0 ? (
                    <ProductVariations
                      variations={variations}
                      productId={product.id}
                    />
                  ) : (
                    <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4">
                      <p className="text-sm text-zinc-600">
                        Este produto não possui variações disponíveis.
                      </p>
                    </div>
                  )}
                </div>

                {/* Simulador de Frete */}
                <ShippingCalculator productId={product.id} />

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

                {/* Garantias e Segurança */}
                <div className="grid grid-cols-2 gap-4 pt-4 border-t border-zinc-200">
                  <div className="flex items-center gap-2 text-sm text-zinc-600">
                    <Lock className="h-4 w-4 text-blue-600" />
                    <span>Checkout Seguro</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-zinc-600">
                    <Shield className="h-4 w-4 text-blue-600" />
                    <span>SSL Protegido</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-zinc-600">
                    <Truck className="h-4 w-4 text-blue-600" />
                    <span>Entrega Rápida</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-zinc-600">
                    <CheckCircle2 className="h-4 w-4 text-blue-600" />
                    <span>Compra Protegida</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Descrição Completa - Sempre mostrar se houver description */}
            {(product.description || product.short_description) && (
              <div className="space-y-6 mb-12">
                <Card className="bg-white border-2 border-zinc-200 shadow-sm">
                  <CardContent className="p-6 sm:p-8">
                    <h2 className="text-2xl font-bold text-zinc-900 mb-6 pb-4 border-b border-zinc-200">
                      Descrição Completa
                    </h2>
                    <div
                      className="prose prose-lg max-w-none text-zinc-700 prose-headings:text-zinc-900 prose-a:text-orange-600 prose-strong:text-zinc-900"
                      dangerouslySetInnerHTML={{
                        __html:
                          product.description || product.short_description,
                      }}
                    />
                  </CardContent>
                </Card>

                {/* Informações Adicionais */}
                <Card className="bg-gradient-to-br from-zinc-50 to-white border border-zinc-200">
                  <CardContent className="p-6">
                    <h3 className="text-xl font-bold text-zinc-900 mb-4">
                      Informações do Produto
                    </h3>
                    <div className="grid sm:grid-cols-2 gap-4">
                      {product.categories && product.categories.length > 0 && (
                        <div>
                          <span className="text-sm font-semibold text-zinc-600">
                            Categoria:
                          </span>
                          <p className="text-zinc-900">
                            {product.categories.map((c) => c.name).join(", ")}
                          </p>
                        </div>
                      )}
                      {product.sku && (
                        <div>
                          <span className="text-sm font-semibold text-zinc-600">
                            SKU:
                          </span>
                          <p className="text-zinc-900">{product.sku}</p>
                        </div>
                      )}
                      <div>
                        <span className="text-sm font-semibold text-zinc-600">
                          Estoque:
                        </span>
                        <p className="text-zinc-900">
                          {product.stock_status === "instock"
                            ? "Em estoque"
                            : product.stock_status === "outofstock"
                              ? "Indisponível"
                              : "Sob consulta"}
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
        </Container>
      </Section>
    </div>
  );
}
