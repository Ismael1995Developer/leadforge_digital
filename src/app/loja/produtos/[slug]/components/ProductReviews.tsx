"use client";

import { useState, useEffect } from "react";
import {
  Star,
  User,
  Calendar,
  CheckCircle2,
  MessageSquare,
} from "lucide-react";
import Image from "next/image";

interface Review {
  id: number;
  date_created: string;
  reviewer: string;
  reviewer_email: string;
  review: string;
  rating: number;
  verified: boolean;
  reviewer_avatar_urls?: {
    "24": string;
    "48": string;
    "96": string;
  };
}

interface ProductReviewsProps {
  productId: number;
  averageRating?: number;
  ratingCount?: number;
}

export function ProductReviews({
  productId,
  averageRating = 0,
  ratingCount = 0,
}: ProductReviewsProps) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchReviews = async () => {
      try {
        setLoading(true);
        const response = await fetch(
          `/api/woocommerce/products/${productId}/reviews`,
        );

        if (!response.ok) {
          throw new Error("Erro ao carregar avaliações");
        }

        const data = await response.json();
        if (data.success && data.reviews) {
          setReviews(data.reviews);
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : "Erro ao carregar avaliações",
        );
      } finally {
        setLoading(false);
      }
    };

    if (productId) {
      fetchReviews();
    }
  }, [productId]);

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  };

  if (loading) {
    return (
      <div className="bg-gradient-to-br from-white via-purple-50/30 to-white rounded-2xl border-2 border-purple-200 shadow-lg overflow-hidden">
        <div className="bg-gradient-to-r from-purple-500 to-purple-600 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm">
              <MessageSquare className="h-6 w-6 text-white" />
            </div>
            <h2 className="text-2xl font-bold text-white">Avaliações</h2>
          </div>
        </div>
        <div className="p-6 lg:p-8">
          <div className="text-center py-8">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-purple-600"></div>
            <p className="mt-4 text-zinc-600">Carregando avaliações...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-white via-purple-50/30 to-white rounded-2xl border-2 border-purple-200 shadow-lg overflow-hidden">
      <div className="bg-gradient-to-r from-purple-500 to-purple-600 px-6 py-4">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/20 rounded-lg flex items-center justify-center backdrop-blur-sm">
              <MessageSquare className="h-6 w-6 text-white" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-white">Avaliações</h2>
              {ratingCount > 0 && (
                <p className="text-sm text-white/80 mt-1">
                  {ratingCount} {ratingCount === 1 ? "avaliação" : "avaliações"}
                </p>
              )}
            </div>
          </div>
          {averageRating > 0 && (
            <div className="flex items-center gap-2 bg-white/20 rounded-lg px-4 py-2 backdrop-blur-sm">
              <div className="flex items-center gap-1">
                {[...Array(5)].map((_, i) => (
                  <Star
                    key={i}
                    className={`h-5 w-5 ${
                      i < Math.floor(averageRating)
                        ? "fill-yellow-400 text-yellow-400"
                        : "fill-white/30 text-white/30"
                    }`}
                  />
                ))}
              </div>
              <span className="text-white font-bold text-lg">
                {averageRating.toFixed(1)}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="p-6 lg:p-8">
        {error ? (
          <div className="text-center py-8">
            <p className="text-red-500">{error}</p>
          </div>
        ) : reviews.length === 0 ? (
          <div className="text-center py-12">
            <MessageSquare className="h-16 w-16 text-zinc-300 mx-auto mb-4" />
            <p className="text-zinc-600 text-lg font-semibold">
              Ainda não há avaliações
            </p>
            <p className="text-zinc-500 text-sm mt-2">
              Seja o primeiro a avaliar este produto!
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {reviews.map((review) => (
              <div
                key={review.id}
                className="bg-white rounded-xl p-6 border border-purple-100 hover:border-purple-300 hover:shadow-md transition-all"
              >
                <div className="flex items-start gap-4">
                  {/* Avatar do Avaliador */}
                  <div className="flex-shrink-0">
                    {review.reviewer_avatar_urls?.["96"] ? (
                      <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-purple-200">
                        <Image
                          src={review.reviewer_avatar_urls["96"]}
                          alt={review.reviewer}
                          width={96}
                          height={96}
                          className="object-cover"
                          unoptimized={true}
                        />
                      </div>
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-gradient-to-br from-purple-400 to-purple-600 flex items-center justify-center border-2 border-purple-200">
                        <User className="h-6 w-6 text-white" />
                      </div>
                    )}
                  </div>

                  {/* Conteúdo da Avaliação */}
                  <div className="flex-1">
                    <div className="flex items-start justify-between mb-2 flex-wrap gap-2">
                      <div>
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <h4 className="font-bold text-zinc-900">
                            {review.reviewer}
                          </h4>
                          {review.verified && (
                            <div className="flex items-center gap-1 text-green-600">
                              <CheckCircle2 className="h-4 w-4" />
                              <span className="text-xs font-semibold">
                                Compra verificada
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-sm text-zinc-500">
                          <div className="flex items-center gap-1">
                            <Calendar className="h-3 w-3" />
                            <span>{formatDate(review.date_created)}</span>
                          </div>
                        </div>
                      </div>
                      {/* Rating */}
                      <div className="flex items-center gap-1">
                        {[...Array(5)].map((_, i) => (
                          <Star
                            key={i}
                            className={`h-4 w-4 ${
                              i < review.rating
                                ? "fill-yellow-400 text-yellow-400"
                                : "fill-zinc-300 text-zinc-300"
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Comentário */}
                    <div className="mt-3">
                      <p className="text-zinc-700 leading-relaxed whitespace-pre-wrap">
                        {review.review}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
