"use client";

import { ProductImageGallery } from "./ProductImageGallery";

interface ProductImage {
  src: string;
  alt: string;
}

interface ProductPageClientProps {
  images: ProductImage[];
  productName: string;
  variationImage?: string | null;
  isOnSale: boolean;
  discountPercent: number;
  isBestseller: boolean;
}

export function ProductPageClient({
  images,
  productName,
  variationImage,
  isOnSale,
  discountPercent,
  isBestseller,
}: ProductPageClientProps) {
  return (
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
  );
}
