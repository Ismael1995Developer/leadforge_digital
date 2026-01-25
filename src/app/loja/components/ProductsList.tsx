"use client";

import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { trackClick, trackItemView } from "@/lib/tracking/userInteractions";
import {
  Percent,
  Sparkles,
  Heart,
  Package,
  TrendingUp,
  AlertCircle,
  Star,
  Eye,
  Truck,
  Clock,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { CountdownTimer } from "@/components/shared/CountdownTimer";
import { ProductSkeleton } from "@/components/ui/ProductSkeleton";
import { BuyButton } from "@/app/loja/produtos/[slug]/components/BuyButton";
import type { Product } from "../types";

// Componente Wishlist Button
function WishlistButton({
  productId,
  isNewProduct,
}: {
  productId: number;
  isNewProduct: boolean;
}) {
  const [isWishlisted, setIsWishlisted] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const wishlist = JSON.parse(localStorage.getItem("wishlist") || "[]");
      setIsWishlisted(wishlist.includes(productId));
    }
  }, [productId]);

  const toggleWishlist = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (typeof window !== "undefined") {
      const wishlist = JSON.parse(localStorage.getItem("wishlist") || "[]");
      if (isWishlisted) {
        const newWishlist = wishlist.filter((id: number) => id !== productId);
        localStorage.setItem("wishlist", JSON.stringify(newWishlist));
        setIsWishlisted(false);
      } else {
        wishlist.push(productId);
        localStorage.setItem("wishlist", JSON.stringify(wishlist));
        setIsWishlisted(true);
      }
    }
  };

  return (
    <button
      onClick={toggleWishlist}
      className={`absolute top-3 right-3 p-2 rounded-full backdrop-blur-sm transition-all z-20 ${
        isWishlisted
          ? "bg-red-500/90 text-white opacity-100"
          : "bg-white/10 text-white opacity-0 group-hover:opacity-100 hover:bg-white/20"
      }`}
      style={{ top: isNewProduct ? "3.5rem" : "0.75rem" }}
      aria-label={
        isWishlisted ? "Remover dos favoritos" : "Adicionar aos favoritos"
      }
    >
      <Heart className={`h-4 w-4 ${isWishlisted ? "fill-white" : ""}`} />
    </button>
  );
}

interface ProductsListProps {
  products: Product[];
}

export function ProductsList({ products }: ProductsListProps) {
  if (products.length === 0) {
    return (
      <div className="text-center py-20">
        <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-zinc-100 mb-6">
          <Package className="h-12 w-12 text-zinc-400" />
        </div>
        <h3 className="text-2xl font-bold text-zinc-900 mb-3">
          Nenhum produto encontrado
        </h3>
        <p className="text-zinc-600 mb-8 max-w-md mx-auto">
          Tente ajustar os filtros para encontrar mais produtos.
        </p>
      </div>
    );
  }

  // Garantir mínimo de 4 slots no grid (usar skeleton se necessário)
  const minGridSlots = 4;
  const displayProducts = [...products];

  // Adicionar skeletons se tiver menos produtos que o mínimo
  while (displayProducts.length < minGridSlots && displayProducts.length > 0) {
    displayProducts.push(null as unknown as (typeof products)[0]); // Placeholder para skeleton
  }

  return (
    <>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl sm:text-2xl font-bold text-zinc-900">
          Produtos
        </h2>
        <span className="text-sm text-zinc-600">
          {products.length} {products.length === 1 ? "produto" : "produtos"}
        </span>
      </div>

      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-6"
        id="produtos"
      >
        {displayProducts.map((product, index) => {
          // Renderizar skeleton se for placeholder
          if (!product) {
            return <ProductSkeleton key={`skeleton-${index}`} />;
          }
          const imageUrl =
            product.images?.[0]?.src || "/placeholder-product.jpg";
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

          // Calcular parcelamento (12x sem juros) - apenas se preço válido
          const installmentValue = isValidPrice ? price / 12 : 0;

          // Buscar meta_data para campos customizados
          const getMetaValue = (key: string): string | null => {
            const meta = product.meta_data?.find((m) => m.key === key);
            return meta ? String(meta.value) : null;
          };

          const fastDelivery =
            getMetaValue("fast_delivery") ||
            getMetaValue("entrega_rapida") ||
            getMetaValue("_fast_delivery");
          const deliveryTime =
            getMetaValue("delivery_time") ||
            getMetaValue("prazo_entrega") ||
            getMetaValue("_delivery_time");
          const deliveryText = deliveryTime
            ? `Entrega em ${deliveryTime}`
            : fastDelivery === "yes" || fastDelivery === "true"
              ? "Entrega rápida"
              : getMetaValue("delivery_text") ||
                getMetaValue("_delivery_text") ||
                "Entrega rápida";

          // Buscar avaliações dinamicamente - tentar múltiplas fontes
          // Type para acessar campos opcionais de rating que podem vir da API
          type ProductWithRating = Product & {
            average_rating?: string | number;
            rating_average?: string | number;
            rating_count?: string | number;
            total_sales?: string | number;
            review_count?: string | number;
            reviews_count?: string | number;
          };

          const productWithRating = product as ProductWithRating;

          // 1. Direto do produto (se disponível) - campos padrão WooCommerce
          // Usar product.rating (já definido como number) ou campos adicionais
          const productRating =
            productWithRating.average_rating ||
            (product.rating !== undefined ? String(product.rating) : null) ||
            productWithRating.rating_average;
          // 2. Do meta_data - vários campos possíveis
          const metaRating =
            getMetaValue("average_rating") ||
            getMetaValue("_average_rating") ||
            getMetaValue("rating") ||
            getMetaValue("_wc_average_rating") ||
            getMetaValue("_wc_rating_count") ||
            getMetaValue("rating_average");
          const averageRating = productRating || metaRating;
          const ratingValue = averageRating
            ? parseFloat(String(averageRating))
            : 0;

          // Buscar contador de avaliações - múltiplas fontes
          const productRatingCount =
            productWithRating.rating_count ||
            productWithRating.total_sales ||
            productWithRating.review_count ||
            productWithRating.reviews_count;
          const metaRatingCount =
            getMetaValue("rating_count") ||
            getMetaValue("_rating_count") ||
            getMetaValue("total_ratings") ||
            getMetaValue("_wc_rating_count") ||
            getMetaValue("review_count") ||
            getMetaValue("_wc_review_count");
          const ratingCount = productRatingCount || metaRatingCount;
          const ratingCountValue = ratingCount
            ? parseInt(String(ratingCount))
            : 0;

          // Se não encontrou avaliações, mas tem pelo menos uma avaliação, mostrar estrelas padrão
          const hasAnyRating = ratingValue > 0 || ratingCountValue > 0;

          // Verificar se é produto novo (via meta_data ou data de criação)
          const isNewProduct =
            getMetaValue("_is_new_product") === "yes" ||
            getMetaValue("_is_new") === "yes" ||
            (product.date_created
              ? new Date(product.date_created) >
                new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
              : false);

          // Verificar se é mais vendido
          const isBestseller =
            getMetaValue("_is_bestseller") === "yes" ||
            getMetaValue("_bestseller") === "yes" ||
            product.tags?.some(
              (tag) =>
                tag.name.toLowerCase().includes("mais vendido") ||
                tag.name.toLowerCase().includes("bestseller"),
            );

          // Verificar últimas unidades
          const isLastUnits =
            product.stock_quantity !== null &&
            product.stock_quantity !== undefined &&
            product.stock_quantity < 10 &&
            product.stock_quantity > 0;

          // Buscar data de término da oferta (campos padrão WooCommerce ou customizado)
          const saleEndDateStr =
            getMetaValue("_sale_price_dates_to") ||
            getMetaValue("_offer_end_date") ||
            getMetaValue("_sale_end_date");
          const saleEndDate = saleEndDateStr
            ? new Date(
                saleEndDateStr.length === 10
                  ? parseInt(saleEndDateStr) * 1000
                  : saleEndDateStr,
              )
            : null;
          const hasActiveCountdown = saleEndDate && saleEndDate > new Date();

          const handleProductClick = () => {
            trackClick("ecommerce", `/loja/produtos/${product.slug}`);
          };

          const handleBuyClick = () => {
            trackClick("ecommerce", `/loja`);
            trackItemView("ecommerce", `/loja`, price);
          };

          // Track item view quando o produto é renderizado (usar useEffect no componente pai ou aqui com key)
          if (typeof window !== "undefined") {
            // Usar setTimeout para evitar múltiplos tracks no mesmo render
            setTimeout(() => {
              trackItemView("ecommerce", `/loja`, price);
            }, 100);
          }

          return (
            <Card
              key={product.id}
              hover
              className="group flex flex-col overflow-hidden bg-white border-2 border-zinc-200 shadow-lg hover:shadow-2xl hover:border-orange-400 transition-all duration-300 card-hover rounded-xl"
            >
              {/* Imagem do Produto */}
              <div className="relative w-full aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 overflow-hidden rounded-t-xl">
                {product.images?.[0]?.src ? (
                  <>
                    <Image
                      src={imageUrl}
                      alt={product.images[0].alt || product.name}
                      fill
                      className="object-cover transition-transform duration-500 group-hover:scale-110"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                      unoptimized={true}
                    />
                    {/* Overlay no hover - Mais visível */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-black/0 to-black/0 group-hover:from-black/50 transition-all duration-300"></div>
                  </>
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200">
                    <Package className="h-16 w-16 text-zinc-400" />
                  </div>
                )}

                {/* Badges - Esquerda - Melhor contraste */}
                <div className="absolute top-3 left-3 flex flex-col gap-2 z-10">
                  {isBestseller && (
                    <div className="bg-gradient-to-r from-purple-600 to-purple-700 text-white px-3 py-1.5 rounded-full text-xs font-bold shadow-xl backdrop-blur-sm border border-purple-400/30">
                      <TrendingUp className="h-3 w-3 inline mr-1" />
                      MAIS VENDIDO
                    </div>
                  )}
                  {isLastUnits && !isBestseller && (
                    <div className="bg-gradient-to-r from-orange-600 to-orange-700 text-white px-3 py-1.5 rounded-full text-xs font-bold shadow-xl backdrop-blur-sm border border-orange-400/30">
                      <AlertCircle className="h-3 w-3 inline mr-1" />
                      ÚLTIMAS UNIDADES
                    </div>
                  )}
                  {isOnSale && discountPercent > 0 && !hasActiveCountdown && (
                    <div className="bg-gradient-to-r from-red-600 to-red-700 text-white px-3 py-1.5 rounded-full text-xs font-bold shadow-xl backdrop-blur-sm border border-red-400/30 flex items-center gap-1">
                      <Percent className="h-3.5 w-3.5" />
                      {discountPercent}% OFF
                    </div>
                  )}
                  {isOnSale && discountPercent > 0 && hasActiveCountdown && (
                    <div className="bg-gradient-to-r from-red-600 to-red-700 text-white px-3 py-1.5 rounded-full text-xs font-bold shadow-xl backdrop-blur-sm border border-red-400/30 flex items-center gap-1">
                      <Percent className="h-3.5 w-3.5" />
                      {discountPercent}% OFF
                    </div>
                  )}
                  {product.stock_status === "outofstock" && (
                    <div className="bg-zinc-900/95 text-white px-3 py-1.5 rounded-full text-xs font-semibold shadow-xl backdrop-blur-sm border border-zinc-700/50">
                      ESGOTADO
                    </div>
                  )}
                </div>

                {/* Badge NOVO - Direita - Melhor contraste */}
                {isNewProduct && (
                  <div className="absolute top-3 right-3 z-10">
                    <div className="relative">
                      <div className="bg-gradient-to-r from-emerald-600 via-emerald-500 to-emerald-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold shadow-xl flex items-center gap-1.5 animate-pulse backdrop-blur-sm border border-emerald-400/30">
                        <Sparkles className="h-3.5 w-3.5" />
                        NOVO
                      </div>
                      <div className="absolute -inset-1 bg-emerald-500/40 rounded-lg blur-md -z-10 animate-pulse"></div>
                    </div>
                  </div>
                )}

                {/* Wishlist Button */}
                <WishlistButton
                  productId={product.id}
                  isNewProduct={isNewProduct}
                />

                {/* Countdown Timer e Badge OFERTA IMPERDÍVEL (se houver oferta ativa) - Na parte inferior da imagem */}
                {hasActiveCountdown && (
                  <div className="absolute bottom-3 left-3 right-3 z-10 space-y-2">
                    {/* Badge OFERTA IMPERDÍVEL */}
                    <div className="bg-gradient-to-r from-amber-600 to-orange-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold text-center shadow-xl backdrop-blur-sm border border-orange-400/30">
                      OFERTA IMPERDÍVEL
                    </div>
                    {/* Countdown Timer */}
                    <div className="bg-black/85 backdrop-blur-sm rounded-lg p-2.5 border-2 border-orange-500/60 shadow-xl">
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <Clock className="h-3.5 w-3.5 text-orange-400 animate-pulse" />
                        <span className="text-[10px] font-bold text-white uppercase tracking-wide">
                          Termina em
                        </span>
                      </div>
                      <CountdownTimer
                        endDate={saleEndDate!}
                        variant="compact"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Conteúdo do Card */}
              <CardContent className="flex flex-col flex-grow p-5 bg-white rounded-b-xl">
                {/* Categoria */}
                {product.categories && product.categories.length > 0 && (
                  <span className="text-xs text-orange-600 font-semibold mb-1.5 uppercase tracking-wide">
                    {product.categories[0].name}
                  </span>
                )}

                {/* Nome do Produto */}
                <h3 className="text-base sm:text-lg font-bold text-zinc-900 mb-2.5 line-clamp-2 min-h-[3rem] group-hover:text-orange-600 transition-colors">
                  {product.name}
                </h3>

                {/* Avaliações - Dinâmicas */}
                {hasAnyRating && (
                  <div className="flex items-center gap-2 mb-3">
                    <div className="flex items-center gap-0.5">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`h-3.5 w-3.5 ${
                            i < Math.floor(ratingValue || 0)
                              ? "fill-orange-500 text-orange-500"
                              : "fill-zinc-300 text-zinc-300"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-xs text-zinc-700 font-medium">
                      {ratingValue > 0 ? ratingValue.toFixed(1) : "0.0"}
                      {ratingCountValue > 0 && (
                        <span className="text-zinc-500">
                          {" "}
                          ({ratingCountValue}{" "}
                          {ratingCountValue === 1 ? "avaliação" : "avaliações"})
                        </span>
                      )}
                    </span>
                  </div>
                )}

                {/* Preço - Mais destaque */}
                <div className="mb-4">
                  {isValidPrice ? (
                    <>
                      <div className="flex items-baseline gap-2 flex-wrap mb-1.5">
                        {isOnSale && isValidRegularPrice && (
                          <span className="text-sm text-zinc-500 line-through font-semibold">
                            R${" "}
                            {regularPrice.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        )}
                        <span className="text-2xl sm:text-3xl font-extrabold text-orange-600 drop-shadow-sm">
                          R${" "}
                          {price.toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                      <p className="text-sm text-zinc-800 font-semibold">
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
                        <p className="text-xs text-orange-600 mt-1.5 font-bold">
                          Economize R${" "}
                          {(regularPrice - price).toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="text-center py-2">
                      <span className="text-lg font-semibold text-zinc-500">
                        Produto sem venda
                      </span>
                    </div>
                  )}
                </div>

                {/* Botões - Melhor contraste */}
                <div className="flex gap-2 mt-auto mb-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 border-2 border-orange-500 text-orange-600 hover:bg-orange-500 hover:text-white hover:border-orange-600 font-semibold"
                    asChild
                  >
                    <Link
                      href={`/loja/produtos/${product.slug}`}
                      onClick={handleProductClick}
                    >
                      <Eye className="h-4 w-4 mr-1" />
                      Ver detalhes
                    </Link>
                  </Button>
                  <div onClick={handleBuyClick} className="flex-1">
                    <BuyButton
                      productId={product.id}
                      size="sm"
                      className="w-full font-bold shadow-lg hover:shadow-xl"
                      disabled={
                        product.stock_status === "outofstock" || !isValidPrice
                      }
                    >
                      {product.stock_status === "outofstock"
                        ? "Indisponível"
                        : !isValidPrice
                          ? "Produto sem venda"
                          : "Comprar"}
                    </BuyButton>
                  </div>
                </div>

                {/* Benefícios - Dinâmicos do WordPress */}
                <div className="pt-3 border-t-2 border-zinc-200">
                  <div className="flex flex-col gap-2">
                    {/* Avaliações - Estrelas */}
                    {hasAnyRating && (
                      <div className="flex items-center gap-2 text-xs text-zinc-700 font-medium">
                        <div className="flex items-center gap-0.5">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              className={`h-3.5 w-3.5 ${
                                i < Math.floor(ratingValue || 0)
                                  ? "fill-orange-500 text-orange-500"
                                  : "fill-zinc-300 text-zinc-300"
                              }`}
                            />
                          ))}
                        </div>
                        <span className="text-zinc-600">
                          {ratingValue > 0 ? ratingValue.toFixed(1) : "0.0"}{" "}
                          {ratingCountValue > 0 &&
                            `(${ratingCountValue} ${ratingCountValue === 1 ? "avaliação" : "avaliações"})`}
                        </span>
                      </div>
                    )}
                    {deliveryText && (
                      <div className="flex items-center gap-2 text-xs text-zinc-700 font-medium">
                        <Truck className="h-3.5 w-3.5 text-blue-600 flex-shrink-0" />
                        <span>{deliveryText}</span>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
