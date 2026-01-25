"use client";

import { useState, useEffect } from "react";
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
  image?: {
    id: number;
    src: string;
    alt: string;
  };
}

interface Attribute {
  id: number;
  name: string;
  options: string[];
}

interface AttributeSelectorProps {
  attributes: Attribute[];
  variations: Variation[];
  productId: number;
  isColor?: boolean;
  onVariationChange?: (variationImage: string | null) => void;
}

export function AttributeSelector({
  attributes,
  variations,
  productId,
  isColor = false,
  onVariationChange,
}: AttributeSelectorProps) {
  const [selectedAttributes, setSelectedAttributes] = useState<
    Record<string, string>
  >({});

  // Encontrar variação correspondente aos atributos selecionados
  const selectedVariation = variations.find((variation) => {
    return attributes.every((attr) => {
      const selectedValue = selectedAttributes[attr.name];
      if (!selectedValue) return false;
      return variation.attributes.some(
        (vAttr) =>
          vAttr.name.toLowerCase() === attr.name.toLowerCase() &&
          vAttr.option.toLowerCase() === selectedValue.toLowerCase(),
      );
    });
  });

  // Notificar mudança de imagem quando variação mudar
  useEffect(() => {
    if (selectedVariation?.image?.src) {
      onVariationChange?.(selectedVariation.image.src);
    } else {
      onVariationChange?.(null);
    }
  }, [selectedVariation, onVariationChange]);

  const handleAttributeSelect = (attrName: string, option: string) => {
    setSelectedAttributes((prev) => ({
      ...prev,
      [attrName]: option,
    }));
  };

  // Mapeamento de cores
  const getColorHex = (colorName: string): string => {
    const colorMap: Record<string, string> = {
      vermelho: "#FF0000",
      red: "#FF0000",
      azul: "#0000FF",
      blue: "#0000FF",
      verde: "#00FF00",
      green: "#00FF00",
      amarelo: "#FFFF00",
      yellow: "#FFFF00",
      preto: "#000000",
      black: "#000000",
      branco: "#FFFFFF",
      white: "#FFFFFF",
      rosa: "#FF69B4",
      pink: "#FF69B4",
      laranja: "#FFA500",
      orange: "#FFA500",
      roxo: "#800080",
      purple: "#800080",
      cinza: "#808080",
      gray: "#808080",
      grey: "#808080",
      marrom: "#8B4513",
      brown: "#8B4513",
      bege: "#F5F5DC",
      beige: "#F5F5DC",
    };

    const normalized = colorName.toLowerCase().trim();
    if (/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/.test(normalized)) {
      return normalized;
    }
    return colorMap[normalized] || "#CCCCCC";
  };

  return (
    <div className="space-y-4">
      {attributes.map((attr) => {
        const isColorAttr =
          attr.name.toLowerCase().includes("cor") ||
          attr.name.toLowerCase().includes("color");
        const selectedValue = selectedAttributes[attr.name];

        return (
          <div key={attr.id}>
            <label className="block text-sm font-semibold text-zinc-900 mb-2">
              {attr.name}:
            </label>
            {isColorAttr || isColor ? (
              // Botões de cor com visual colorido
              <div className="flex flex-wrap gap-2">
                {attr.options.map((option, idx) => {
                  const colorHex = getColorHex(option);
                  const isSelected = selectedValue === option;

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleAttributeSelect(attr.name, option)}
                      className={`relative w-12 h-12 rounded-full border-2 transition-all shadow-sm hover:shadow-md ${
                        isSelected
                          ? "border-orange-500 ring-2 ring-orange-300 ring-offset-2"
                          : "border-zinc-300 hover:border-orange-500"
                      }`}
                      style={{ backgroundColor: colorHex }}
                      title={option}
                    >
                      {colorHex === "#FFFFFF" && (
                        <div className="absolute inset-0 border-2 border-zinc-300 rounded-full" />
                      )}
                      {isSelected && (
                        <div className="absolute -top-1 -right-1 w-4 h-4 bg-orange-500 rounded-full border-2 border-white flex items-center justify-center">
                          <span className="text-white text-xs">✓</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              // Botões normais para outros atributos
              <div className="flex flex-wrap gap-2">
                {attr.options.map((option, idx) => {
                  const isSelected = selectedValue === option;

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleAttributeSelect(attr.name, option)}
                      className={`px-4 py-2 border-2 rounded-lg transition-all text-sm font-medium ${
                        isSelected
                          ? "border-orange-500 bg-orange-50 text-orange-700"
                          : "border-zinc-300 hover:border-orange-500 hover:bg-orange-50"
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {/* Mostrar variação selecionada e botão de compra */}
      {selectedVariation && (
        <div className="mt-4 p-4 bg-orange-50 border-2 border-orange-200 rounded-lg">
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-sm font-semibold text-zinc-900">
                Variação selecionada:
              </p>
              <p className="text-lg font-bold text-orange-600">
                R${" "}
                {parseFloat(
                  selectedVariation.sale_price || selectedVariation.price,
                ).toLocaleString("pt-BR", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>
            <div className="text-sm">
              {selectedVariation.stock_status === "instock" ? (
                <span className="text-green-600 font-semibold">
                  ✓ Em estoque
                </span>
              ) : selectedVariation.stock_status === "outofstock" ? (
                <span className="text-red-600 font-semibold">
                  ✗ Indisponível
                </span>
              ) : (
                <span className="text-yellow-600 font-semibold">
                  ⚠ Sob consulta
                </span>
              )}
            </div>
          </div>
          <BuyButton
            productId={productId}
            variationId={selectedVariation.id}
            className="w-full"
            disabled={selectedVariation.stock_status === "outofstock"}
          >
            {selectedVariation.stock_status === "outofstock"
              ? "Indisponível"
              : "Comprar Agora"}
          </BuyButton>
        </div>
      )}
    </div>
  );
}
