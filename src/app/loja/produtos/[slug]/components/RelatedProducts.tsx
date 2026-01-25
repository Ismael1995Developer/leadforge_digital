"use client";

import Link from "next/link";
import Image from "next/image";
import { Package, Star, Percent } from "lucide-react";
import { Card } from "@/components/ui/Card";

interface RelatedProduct {
  id: number;
  name: string;
  slug: string;
  price: string;
  sale_price: string;
  regular_price: string;
  on_sale: boolean;
  images: Array<{
    src: string;
    alt: string;
  }>;
  stock_status: "instock" | "outofstock" | "onbackorder";
  average_rating?: string;
  rating_count?: string;
  meta_data?: Array<{
    key: string;
    value: string | number | boolean;
  }>;
}

interface RelatedProductsProps {
  products: RelatedProduct[];
  currentProductId: number;
}

export function RelatedProducts({
  products,
  currentProductId,
}: RelatedProductsProps) {
  // Filtrar o produto atual
  const filteredProducts = products.filter((p) => p.id !== currentProductId);

  if (filteredProducts.length === 0) {
    return null;
  }

  return (
    <div className="bg-gradient-to-br from-white via-orange-50/20 to-white rounded-2xl border-2 border-orange-200 shadow-xl overflow-hidden">
      {/* Header - Cores mais suaves e elegantes */}
      <div className="bg-gradient-to-r from-orange-500 via-orange-600 to-orange-700 px-6 py-4">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <h2 className="text-2xl font-bold text-white flex items-center gap-3">
            <Package className="h-6 w-6" />
            Produtos Relacionados
          </h2>
          <span className="text-sm text-white/90 bg-white/20 px-3 py-1 rounded-full font-semibold">
            {filteredProducts.length}{" "}
            {filteredProducts.length === 1 ? "produto" : "produtos"}
          </span>
        </div>
      </div>

      <div className="p-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {filteredProducts.map((product) => {
            const price = parseFloat(
              product.sale_price || product.price || "0",
            );
            const regularPrice = product.regular_price
              ? parseFloat(product.regular_price)
              : null;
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
            const averageRating = product.average_rating
              ? parseFloat(product.average_rating)
              : 0;

            // Buscar rating_count do meta_data se não vier direto
            const getMetaValue = (key: string): string | null => {
              const meta = product.meta_data?.find((m) => m.key === key);
              return meta ? String(meta.value) : null;
            };

            const ratingCount = product.rating_count
              ? parseInt(product.rating_count)
              : (() => {
                  const count =
                    getMetaValue("rating_count") ||
                    getMetaValue("_rating_count");
                  return count ? parseInt(count) : 0;
                })();

            return (
              <Link
                key={product.id}
                href={`/loja/produtos/${product.slug}`}
                className="group"
              >
                <Card className="h-full flex flex-col overflow-hidden bg-white border-2 border-orange-100 hover:border-orange-400 hover:shadow-xl transition-all duration-300 rounded-lg shadow-sm">
                  {/* Imagem do Produto - Miniatura */}
                  <div className="relative w-full aspect-square bg-gradient-to-br from-orange-50 to-orange-100/50 overflow-hidden">
                    {product.images?.[0]?.src ? (
                      <Image
                        src={product.images[0].src}
                        alt={product.images[0].alt || product.name}
                        fill
                        className="object-cover transition-transform duration-300 group-hover:scale-110"
                        sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 20vw"
                        unoptimized={true}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Package className="h-8 w-8 text-orange-300" />
                      </div>
                    )}

                    {/* Badges - Cores mais suaves */}
                    <div className="absolute top-2 left-2 flex flex-col gap-1 z-10">
                      {isOnSale && discountPercent > 0 && (
                        <div className="bg-gradient-to-r from-red-500 to-red-600 text-white px-2 py-1 rounded-full text-[10px] font-bold shadow-lg backdrop-blur-sm border border-red-300/50 flex items-center gap-0.5">
                          <Percent className="h-2.5 w-2.5" />
                          {discountPercent}%
                        </div>
                      )}
                      {product.stock_status === "outofstock" && (
                        <div className="bg-gradient-to-r from-slate-600 to-slate-700 text-white px-2 py-1 rounded-full text-[10px] font-semibold shadow-lg backdrop-blur-sm border border-slate-500/50">
                          ESGOTADO
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Conteúdo - Compacto com melhor contraste */}
                  <div className="p-3 flex flex-col flex-grow bg-white">
                    {/* Nome do Produto - Cor mais suave */}
                    <h3 className="text-xs sm:text-sm font-bold text-slate-700 mb-2 line-clamp-2 min-h-[2.5rem] group-hover:text-orange-600 transition-colors">
                      {product.name}
                    </h3>

                    {/* Avaliações - Compacto com contador dinâmico */}
                    {averageRating > 0 && (
                      <div className="flex items-center gap-1 mb-2 flex-wrap">
                        <div className="flex items-center gap-0.5">
                          {[...Array(5)].map((_, i) => (
                            <Star
                              key={i}
                              className={`h-2.5 w-2.5 ${
                                i < Math.floor(averageRating)
                                  ? "fill-yellow-400 text-yellow-400"
                                  : "fill-orange-200 text-orange-200"
                              }`}
                            />
                          ))}
                        </div>
                        <span className="text-[10px] text-slate-600 font-medium">
                          {averageRating.toFixed(1)}
                        </span>
                        {ratingCount > 0 && (
                          <>
                            <span className="text-[10px] text-slate-400">
                              •
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {ratingCount}{" "}
                              {ratingCount === 1 ? "avaliação" : "avaliações"}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Preço - Compacto com melhor contraste */}
                    <div className="mt-auto">
                      {isValidPrice ? (
                        <div className="space-y-1">
                          <div className="flex items-baseline gap-1 flex-wrap">
                            {isOnSale && isValidRegularPrice && (
                              <span className="text-[10px] text-slate-500 line-through font-semibold">
                                R${" "}
                                {regularPrice.toLocaleString("pt-BR", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </span>
                            )}
                            <span className="text-base sm:text-lg font-extrabold text-orange-600">
                              R${" "}
                              {price.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-600">
                            ou 12x sem juros
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-slate-500">
                          Produto sem venda
                        </span>
                      )}
                    </div>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
