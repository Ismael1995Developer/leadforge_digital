"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { WordPressPost } from "@/lib/wordpress";
import { getPostFeaturedImage, cleanExcerpt } from "@/lib/wordpress";

interface BannerCarouselProps {
  posts: WordPressPost[];
  autoPlayInterval?: number; // em milissegundos
  fullWidth?: boolean; // Nova prop para largura total
}

// Array com todas as opções de texto promocional
const PROMOTIONAL_BUTTON_TEXTS = [
  "Descobrir Agora",
  "Ver Ofertas Agora",
  "Aproveitar Agora",
  "Conhecer Agora",
  "Explorar Ofertas",
  "Ver Promoções",
];

/**
 * Gera um texto promocional baseado em data e índice do post
 * Varia por: dia do mês + dia da semana + índice do post + ID do post
 */
function getPromotionalButtonText(postIndex: number, postId: number): string {
  const now = new Date();
  const dayOfMonth = now.getDate(); // 1-31
  const dayOfWeek = now.getDay(); // 0-6 (domingo = 0)

  // Combina múltiplos fatores para gerar um índice único
  // Isso garante variação por data, dia da semana, post e usuário (se mudar de post)
  const combinedIndex =
    (dayOfMonth + dayOfWeek + postIndex + postId) %
    PROMOTIONAL_BUTTON_TEXTS.length;

  return PROMOTIONAL_BUTTON_TEXTS[combinedIndex];
}

export function BannerCarousel({
  posts,
  autoPlayInterval = 5000,
  fullWidth = false, // Padrão false para manter compatibilidade
}: BannerCarouselProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);

  // Auto-play - hooks devem ser chamados antes de qualquer return condicional
  useEffect(() => {
    if (!isAutoPlaying || !posts || posts.length <= 1) return;

    const interval = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % posts.length);
    }, autoPlayInterval);

    return () => clearInterval(interval);
  }, [isAutoPlaying, posts, autoPlayInterval]);

  // Se não houver posts, não renderizar
  if (!posts || posts.length === 0) {
    return null;
  }

  const goToSlide = (index: number) => {
    setCurrentIndex(index);
    setIsAutoPlaying(false);
    // Retomar auto-play após 10 segundos
    setTimeout(() => setIsAutoPlaying(true), 10000);
  };

  const goToPrevious = () => {
    setCurrentIndex((prev) => (prev - 1 + posts.length) % posts.length);
    setIsAutoPlaying(false);
    setTimeout(() => setIsAutoPlaying(true), 10000);
  };

  const goToNext = () => {
    setCurrentIndex((prev) => (prev + 1) % posts.length);
    setIsAutoPlaying(false);
    setTimeout(() => setIsAutoPlaying(true), 10000);
  };

  const currentPost = posts[currentIndex];
  const featuredImage = getPostFeaturedImage(currentPost);
  const excerpt = cleanExcerpt(currentPost.excerpt.rendered);

  // Gerar texto do botão baseado em data e post atual
  const buttonText = getPromotionalButtonText(currentIndex, currentPost.id);

  return (
    <section
      className={`relative w-full bg-gradient-to-br from-orange-50 via-zinc-50 to-orange-100 ${fullWidth ? "py-0" : "py-8 sm:py-12"}`}
    >
      {fullWidth ? (
        // Versão full width - sem container
        <div className="relative w-full">
          <div className="relative overflow-hidden bg-white">
            {/* Slide */}
            <div className="relative aspect-[16/6] min-h-[300px] sm:min-h-[350px] lg:min-h-[400px] xl:min-h-[450px]">
              {featuredImage ? (
                <Image
                  src={featuredImage.src}
                  alt={featuredImage.alt}
                  fill
                  className="object-cover"
                  priority={currentIndex === 0}
                  sizes="100vw"
                  unoptimized={true}
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-orange-200 to-orange-300 flex items-center justify-center">
                  <span className="text-white text-2xl font-bold">
                    {currentPost.title.rendered}
                  </span>
                </div>
              )}

              {/* Overlay gradiente */}
              <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/40 to-transparent" />

              {/* Conteúdo do slide */}
              <div className="absolute inset-0 flex items-center">
                <div className="w-full px-4 sm:px-8 lg:px-12">
                  <div className="max-w-2xl">
                    <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-white mb-4 drop-shadow-lg">
                      {currentPost.title.rendered}
                    </h2>
                    {excerpt && (
                      <p className="text-white/90 text-sm sm:text-base mb-6 line-clamp-2 drop-shadow-md">
                        {excerpt}
                      </p>
                    )}
                    <Link
                      href={currentPost.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-6 py-3 rounded-lg transition-all duration-200 shadow-lg hover:shadow-xl transform hover:scale-105"
                    >
                      {buttonText}
                      <ChevronRight className="h-5 w-5" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>

            {/* Navegação - Setas */}
            {posts.length > 1 && (
              <>
                <button
                  onClick={goToPrevious}
                  className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white text-orange-600 p-2 rounded-full shadow-lg transition-all duration-200 hover:scale-110 z-10"
                  aria-label="Slide anterior"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button
                  onClick={goToNext}
                  className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white text-orange-600 p-2 rounded-full shadow-lg transition-all duration-200 hover:scale-110 z-10"
                  aria-label="Próximo slide"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              </>
            )}

            {/* Indicadores (Dots) */}
            {posts.length > 1 && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2 z-10">
                {posts.map((_, index) => (
                  <button
                    key={index}
                    onClick={() => goToSlide(index)}
                    className={`h-2 rounded-full transition-all duration-300 ${
                      index === currentIndex
                        ? "w-8 bg-orange-500"
                        : "w-2 bg-white/60 hover:bg-white/80"
                    }`}
                    aria-label={`Ir para slide ${index + 1}`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        // Versão original com container
        <div className="container mx-auto px-4">
          <div className="relative max-w-6xl mx-auto">
            {/* Carousel Container */}
            <div className="relative overflow-hidden rounded-2xl shadow-2xl bg-white">
              {/* Slide */}
              <div className="relative aspect-[16/6] min-h-[300px] sm:min-h-[400px]">
                {featuredImage ? (
                  <Image
                    src={featuredImage.src}
                    alt={featuredImage.alt}
                    fill
                    className="object-cover"
                    priority={currentIndex === 0}
                    sizes="(max-width: 768px) 100vw, (max-width: 1200px) 90vw, 1200px"
                    unoptimized={true}
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-orange-200 to-orange-300 flex items-center justify-center">
                    <span className="text-white text-2xl font-bold">
                      {currentPost.title.rendered}
                    </span>
                  </div>
                )}

                {/* Overlay gradiente */}
                <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/40 to-transparent" />

                {/* Conteúdo do slide */}
                <div className="absolute inset-0 flex items-center">
                  <div className="container mx-auto px-4 sm:px-8 lg:px-12">
                    <div className="max-w-2xl">
                      <h2 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-white mb-4 drop-shadow-lg">
                        {currentPost.title.rendered}
                      </h2>
                      {excerpt && (
                        <p className="text-white/90 text-sm sm:text-base mb-6 line-clamp-2 drop-shadow-md">
                          {excerpt}
                        </p>
                      )}
                      <Link
                        href={currentPost.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-6 py-3 rounded-lg transition-all duration-200 shadow-lg hover:shadow-xl transform hover:scale-105"
                      >
                        {buttonText}
                        <ChevronRight className="h-5 w-5" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>

              {/* Navegação - Setas */}
              {posts.length > 1 && (
                <>
                  <button
                    onClick={goToPrevious}
                    className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white text-orange-600 p-2 rounded-full shadow-lg transition-all duration-200 hover:scale-110 z-10"
                    aria-label="Slide anterior"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <button
                    onClick={goToNext}
                    className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white text-orange-600 p-2 rounded-full shadow-lg transition-all duration-200 hover:scale-110 z-10"
                    aria-label="Próximo slide"
                  >
                    <ChevronRight className="h-6 w-6" />
                  </button>
                </>
              )}

              {/* Indicadores (Dots) */}
              {posts.length > 1 && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2 z-10">
                  {posts.map((_, index) => (
                    <button
                      key={index}
                      onClick={() => goToSlide(index)}
                      className={`h-2 rounded-full transition-all duration-300 ${
                        index === currentIndex
                          ? "w-8 bg-orange-500"
                          : "w-2 bg-white/60 hover:bg-white/80"
                      }`}
                      aria-label={`Ir para slide ${index + 1}`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
