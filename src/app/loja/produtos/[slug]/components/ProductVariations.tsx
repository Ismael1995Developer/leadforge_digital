"use client";

import { useState } from "react";
import { BuyButton } from "./BuyButton";

interface Variation {
  id: number;
  price: string;
  regular_price: string;
  sale_price: string;
  on_sale: boolean;
  stock_status: "instock" | "outofstock" | "onbackorder";
  attributes: Array<{
    id: number;
    name: string;
    option: string;
  }>;
}

interface ProductVariationsProps {
  variations: Variation[];
  productId: number;
}

export function ProductVariations({
  variations,
  productId,
}: ProductVariationsProps) {
  const [selectedVariation, setSelectedVariation] = useState<number | null>(
    null,
  );

  const selectedVar = selectedVariation
    ? variations.find((v) => v.id === selectedVariation)
    : null;

  if (variations.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Seleção de Variações */}
      <div className="space-y-3">
        {variations.map((variation) => {
          const price = parseFloat(variation.sale_price || variation.price);
          const regularPrice = variation.regular_price
            ? parseFloat(variation.regular_price)
            : null;
          const isSelected = selectedVariation === variation.id;

          return (
            <div
              key={variation.id}
              className={`border-2 rounded-lg p-4 cursor-pointer transition-all ${
                isSelected
                  ? "border-orange-500 bg-orange-50 shadow-md"
                  : "border-zinc-200 hover:border-orange-300 bg-white"
              }`}
              onClick={() => setSelectedVariation(variation.id)}
            >
              <div className="flex items-center justify-between">
                <div className="flex-1">
                  <div className="flex flex-wrap gap-2 mb-2">
                    {variation.attributes.map((attr, idx) => (
                      <span
                        key={idx}
                        className="text-sm font-medium text-zinc-700 bg-zinc-100 px-3 py-1 rounded-full"
                      >
                        {attr.name}: <strong>{attr.option}</strong>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-baseline gap-2">
                    {regularPrice && variation.on_sale && (
                      <span className="text-sm text-zinc-400 line-through">
                        R${" "}
                        {regularPrice.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    )}
                    <span className="text-lg font-bold text-orange-600">
                      R${" "}
                      {price.toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 mt-1">
                    {variation.stock_status === "instock" ? (
                      <span className="text-green-600">✓ Em estoque</span>
                    ) : variation.stock_status === "outofstock" ? (
                      <span className="text-red-600">✗ Indisponível</span>
                    ) : (
                      <span className="text-yellow-600">⚠ Sob consulta</span>
                    )}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Botão de compra com variação selecionada */}
      {selectedVar && (
        <BuyButton
          productId={productId}
          variationId={selectedVar.id}
          className="w-full"
        >
          {selectedVar.stock_status === "outofstock"
            ? "Indisponível"
            : "Comprar esta Variação"}
        </BuyButton>
      )}
    </div>
  );
}
