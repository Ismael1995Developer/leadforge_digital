"use client";

import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Percent } from "lucide-react";
import type { Product } from "../types";

interface PromotionalProductAdProps {
  products: Product[];
}

export function PromotionalProductAd({ products }: PromotionalProductAdProps) {
  // Buscar produtos com tag "promoção" ou "promocao"
  const promotionalProducts = products.filter((product) => {
    if (!product.tags || product.tags.length === 0) return false;
    return product.tags.some(
      (tag) =>
        tag.name.toLowerCase().includes("promoção") ||
        tag.name.toLowerCase().includes("promocao") ||
        tag.name.toLowerCase().includes("promoção") ||
        tag.slug.toLowerCase().includes("promocao"),
    );
  });

  // Se não houver produtos promocionais, não renderizar
  if (promotionalProducts.length === 0) {
    return null;
  }

  // Selecionar o primeiro produto promocional (ou pode ser aleatório)
  const featuredProduct = promotionalProducts[0];

  const price = parseFloat(
    featuredProduct.sale_price || featuredProduct.price || "0",
  );
  const regularPrice = featuredProduct.regular_price
    ? parseFloat(featuredProduct.regular_price)
    : null;

  // Verificar se o preço é válido
  const isValidPrice = !isNaN(price) && price > 0;
  const isValidRegularPrice =
    regularPrice !== null && !isNaN(regularPrice) && regularPrice > 0;

  const isOnSale =
    featuredProduct.on_sale &&
    featuredProduct.sale_price &&
    isValidPrice &&
    isValidRegularPrice;
  const discountPercent =
    isOnSale && isValidRegularPrice && isValidPrice
      ? Math.round(((regularPrice - price) / regularPrice) * 100)
      : 0;

  // Se não houver preço válido, não renderizar o anúncio
  if (!isValidPrice) {
    return null;
  }

  const productImage = featuredProduct.images?.[0]?.src || "";

  return (
    <div className="w-full bg-gradient-to-r from-orange-500 via-orange-600 to-red-600 rounded-lg shadow-xl overflow-hidden my-4">
      <Link
        href={`/loja/produtos/${featuredProduct.slug}`}
        className="flex flex-col md:flex-row items-center gap-4 p-6 hover:opacity-95 transition-opacity"
      >
        {/* Imagem do Produto */}
        {productImage && (
          <div className="relative w-full md:w-48 h-48 flex-shrink-0 bg-white rounded-lg overflow-hidden">
            <Image
              src={productImage}
              alt={featuredProduct.name}
              fill
              className="object-contain p-2"
              sizes="(max-width: 768px) 100vw, 192px"
              unoptimized={true}
            />
            {isOnSale && discountPercent > 0 && (
              <div className="absolute top-2 right-2 bg-red-600 text-white text-xs font-bold px-2 py-1 rounded-full flex items-center gap-1">
                <Percent className="h-3 w-3" />
                {discountPercent}% OFF
              </div>
            )}
          </div>
        )}

        {/* Informações do Produto */}
        <div className="flex-1 text-white">
          <div className="mb-2">
            <span className="text-sm font-semibold bg-white/20 px-3 py-1 rounded-full inline-block">
              🔥 OFERTA ESPECIAL
            </span>
          </div>
          <h3 className="text-xl md:text-2xl font-bold mb-2 line-clamp-2">
            {featuredProduct.name}
          </h3>
          {featuredProduct.short_description && (
            <p className="text-white/90 text-sm mb-3 line-clamp-2">
              {featuredProduct.short_description.replace(/<[^>]*>/g, "")}
            </p>
          )}
          <div className="flex items-center gap-3 mb-3">
            {isValidRegularPrice && isOnSale && (
              <span className="text-white/70 line-through text-lg">
                R${" "}
                {regularPrice.toLocaleString("pt-BR", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            )}
            <span className="text-3xl font-bold">
              R${" "}
              {price.toLocaleString("pt-BR", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          </div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span>Ver Oferta</span>
            <ArrowRight className="h-4 w-4" />
          </div>
        </div>
      </Link>
    </div>
  );
}
