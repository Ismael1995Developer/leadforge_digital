"use client";

import { useState } from "react";
import { ProductImageGallery } from "./ProductImageGallery";
import { AttributeSelector } from "./AttributeSelector";

interface ProductImage {
  src: string;
  alt: string;
}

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

interface ProductImageWrapperProps {
  images: ProductImage[];
  productName: string;
  variationAttributes: Attribute[];
  variations: Variation[];
  productId: number;
  isOnSale: boolean;
  discountPercent: number;
  isBestseller: boolean;
}

export function ProductImageWrapper({
  images,
  productName,
  variationAttributes,
  variations,
  productId,
  isOnSale,
  discountPercent,
  isBestseller,
}: ProductImageWrapperProps) {
  const [variationImage, setVariationImage] = useState<string | null>(null);

  return (
    <>
      {/* Galeria de Imagens - Sempre renderizar */}
      <div className="lg:col-span-5">
        <ProductImageGallery
          images={images}
          productName={productName}
          variationImage={variationImage}
          isOnSale={isOnSale}
          discountPercent={discountPercent}
          isBestseller={isBestseller}
        />
      </div>

      {/* Atributos de Variação - Sempre renderizar espaço para manter layout consistente */}
      <div className="lg:col-span-7">
        {variationAttributes.length > 0 ? (
          <AttributeSelector
            attributes={variationAttributes}
            variations={variations}
            productId={productId}
            onVariationChange={setVariationImage}
          />
        ) : (
          // Espaço vazio para manter o layout consistente quando não há atributos de variação
          <div className="hidden lg:block" />
        )}
      </div>
    </>
  );
}
