"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import { Package, Play, ChevronLeft, ChevronRight } from "lucide-react";
import { Percent, TrendingUp } from "lucide-react";

interface ProductImage {
  src: string;
  alt: string;
}

interface ProductImageGalleryProps {
  images: ProductImage[];
  productName: string;
  variationImage?: string | null;
  isOnSale?: boolean;
  discountPercent?: number;
  isBestseller?: boolean;
}

export function ProductImageGallery({
  images,
  productName,
  variationImage,
  isOnSale = false,
  discountPercent = 0,
  isBestseller = false,
}: ProductImageGalleryProps) {
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [currentImage, setCurrentImage] = useState(images[0]?.src || "");
  const [isManualSelection, setIsManualSelection] = useState(false);
  const [thumbnailStartIndex, setThumbnailStartIndex] = useState(0);

  // Número de miniaturas visíveis por vez (ajustável)
  const THUMBNAILS_PER_VIEW = 5;
  const hasManyImages = images.length > THUMBNAILS_PER_VIEW;

  // Atualizar imagem quando variação mudar (só se não houver seleção manual)
  useEffect(() => {
    if (variationImage && !isManualSelection) {
      const variationImageIndex = images.findIndex(
        (img) => img.src === variationImage,
      );
      if (variationImageIndex !== -1) {
        setSelectedImageIndex(variationImageIndex);
        setCurrentImage(variationImage);
        // Ajustar scroll das miniaturas se necessário
        if (
          hasManyImages &&
          variationImageIndex >= thumbnailStartIndex + THUMBNAILS_PER_VIEW
        ) {
          setThumbnailStartIndex(
            Math.max(0, variationImageIndex - THUMBNAILS_PER_VIEW + 1),
          );
        }
      } else {
        setCurrentImage(variationImage);
      }
    } else if (!variationImage && !isManualSelection) {
      setCurrentImage(images[selectedImageIndex]?.src || images[0]?.src || "");
    }
  }, [
    variationImage,
    images,
    selectedImageIndex,
    isManualSelection,
    hasManyImages,
    thumbnailStartIndex,
  ]);

  const handleThumbnailClick = (index: number) => {
    setSelectedImageIndex(index);
    setCurrentImage(images[index]?.src || "");
    setIsManualSelection(true);

    // Ajustar scroll das miniaturas se necessário
    if (hasManyImages) {
      if (index < thumbnailStartIndex) {
        setThumbnailStartIndex(Math.max(0, index));
      } else if (index >= thumbnailStartIndex + THUMBNAILS_PER_VIEW) {
        setThumbnailStartIndex(Math.max(0, index - THUMBNAILS_PER_VIEW + 1));
      }
    }
  };

  // Resetar seleção manual quando a variação mudar
  useEffect(() => {
    if (variationImage) {
      setIsManualSelection(false);
    }
  }, [variationImage]);

  const handleThumbnailScroll = (direction: "up" | "down") => {
    if (direction === "up") {
      setThumbnailStartIndex(Math.max(0, thumbnailStartIndex - 1));
    } else {
      setThumbnailStartIndex(
        Math.min(images.length - THUMBNAILS_PER_VIEW, thumbnailStartIndex + 1),
      );
    }
  };

  const visibleThumbnails = hasManyImages
    ? images.slice(
        thumbnailStartIndex,
        thumbnailStartIndex + THUMBNAILS_PER_VIEW,
      )
    : images;

  if (!images || images.length === 0) {
    return (
      <div className="flex-1 relative aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-xl overflow-hidden shadow-xl border-2 border-zinc-200">
        <div className="w-full h-full flex items-center justify-center">
          <Package className="h-24 w-24 text-zinc-400" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row gap-4">
      {/* Miniaturas - Layout Adaptativo */}
      {images.length > 1 && (
        <div className="flex-shrink-0">
          {hasManyImages ? (
            // Layout para muitas imagens: Grid compacto
            <div className="flex flex-col gap-2">
              {/* Botão de scroll para cima */}
              {thumbnailStartIndex > 0 && (
                <button
                  onClick={() => handleThumbnailScroll("up")}
                  className="w-full py-2 bg-zinc-100 hover:bg-zinc-200 rounded-lg border border-zinc-300 transition-colors flex items-center justify-center"
                  aria-label="Rolar miniaturas para cima"
                >
                  <ChevronLeft className="h-4 w-4 text-zinc-600 rotate-90" />
                </button>
              )}

              {/* Grid de miniaturas compacto */}
              <div
                className="grid grid-cols-2 lg:grid-cols-1 gap-2 max-h-[500px] overflow-y-auto"
                style={{
                  scrollbarWidth: "thin",
                  scrollbarColor: "#d4d4d8 #f4f4f5",
                }}
              >
                {visibleThumbnails.map((image, localIndex) => {
                  const globalIndex = hasManyImages
                    ? thumbnailStartIndex + localIndex
                    : localIndex;

                  const isSelected =
                    variationImage && image.src === variationImage
                      ? true
                      : !variationImage && globalIndex === selectedImageIndex;

                  return (
                    <div
                      key={globalIndex}
                      onClick={() => handleThumbnailClick(globalIndex)}
                      className={`relative aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-lg overflow-hidden border-2 shadow-sm hover:shadow-md transition-all cursor-pointer ${
                        isSelected
                          ? "border-orange-500 shadow-md ring-2 ring-orange-200"
                          : "border-zinc-200 hover:border-orange-400"
                      }`}
                    >
                      <Image
                        src={image.src}
                        alt={image.alt || `${productName} - ${globalIndex + 1}`}
                        fill
                        className="object-cover"
                        sizes="(max-width: 1024px) 80px, 80px"
                        unoptimized={true}
                      />
                      {globalIndex === 0 && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                          <Play className="h-4 w-4 text-white" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Botão de scroll para baixo */}
              {thumbnailStartIndex + THUMBNAILS_PER_VIEW < images.length && (
                <button
                  onClick={() => handleThumbnailScroll("down")}
                  className="w-full py-2 bg-zinc-100 hover:bg-zinc-200 rounded-lg border border-zinc-300 transition-colors flex items-center justify-center"
                  aria-label="Rolar miniaturas para baixo"
                >
                  <ChevronRight className="h-4 w-4 text-zinc-600 rotate-90" />
                </button>
              )}

              {/* Indicador de posição */}
              <div className="text-xs text-center text-zinc-500 py-1">
                {thumbnailStartIndex + 1}-
                {Math.min(
                  thumbnailStartIndex + THUMBNAILS_PER_VIEW,
                  images.length,
                )}{" "}
                de {images.length}
              </div>
            </div>
          ) : (
            // Layout para poucas imagens: Coluna vertical tradicional
            <div className="flex flex-row lg:flex-col gap-3 max-h-[600px] overflow-y-auto lg:overflow-visible">
              {images.map((image, index) => {
                const isSelected =
                  variationImage && image.src === variationImage
                    ? true
                    : !variationImage && index === selectedImageIndex;

                return (
                  <div
                    key={index}
                    onClick={() => handleThumbnailClick(index)}
                    className={`relative aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-lg overflow-hidden border-2 shadow-sm hover:shadow-md transition-all cursor-pointer flex-shrink-0 ${
                      isSelected
                        ? "border-orange-500 shadow-md ring-2 ring-orange-200"
                        : "border-zinc-200 hover:border-orange-400"
                    }`}
                    style={{ width: "80px", height: "80px" }}
                  >
                    <Image
                      src={image.src}
                      alt={image.alt || `${productName} - ${index + 1}`}
                      fill
                      className="object-cover"
                      sizes="80px"
                      unoptimized={true}
                    />
                    {index === 0 && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                        <Play className="h-5 w-5 text-white" />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Imagem Principal - Sempre bem preenchida */}
      <div className="flex-1 relative aspect-square bg-gradient-to-br from-zinc-50 to-zinc-100 rounded-xl overflow-hidden shadow-xl border-2 border-zinc-200 min-h-[400px]">
        {currentImage ? (
          <Image
            src={currentImage}
            alt={productName}
            fill
            className="object-contain p-4 transition-opacity duration-300"
            sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 40vw"
            unoptimized={true}
            priority={selectedImageIndex === 0 && !variationImage}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Package className="h-24 w-24 text-zinc-400" />
          </div>
        )}

        {/* Badges de Oferta */}
        {isOnSale && discountPercent > 0 && (
          <div className="absolute top-4 left-4 flex flex-col gap-2 z-10">
            <div className="flex items-center gap-1 bg-gradient-to-r from-red-600 to-red-700 text-white px-4 py-2 rounded-full text-sm font-bold shadow-xl backdrop-blur-sm border border-red-400/30">
              <Percent className="h-4 w-4" />
              {discountPercent}% OFF
            </div>
            {isBestseller && (
              <div className="bg-gradient-to-r from-purple-600 to-purple-700 text-white px-4 py-2 rounded-full text-sm font-bold shadow-xl backdrop-blur-sm border border-purple-400/30 flex items-center gap-1">
                <TrendingUp className="h-3 w-3" />
                MAIS VENDIDO
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
