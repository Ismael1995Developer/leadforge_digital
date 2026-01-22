"use client";

import { useState } from "react";
import { Gift, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { GeneratedCoupon } from "@/lib/coupons/generator";

interface CouponPopupProps {
  isOpen: boolean;
  onClose: () => void;
  onUseCoupon: () => void;
  coupon: GeneratedCoupon;
}

export function CouponPopup({
  isOpen,
  onClose,
  onUseCoupon,
  coupon,
}: CouponPopupProps) {
  const [isCopied, setIsCopied] = useState(false);

  const getPageTypeLabel = () => {
    switch (coupon.pageType) {
      case "ecommerce":
        return "sua compra";
      case "servicos":
        return "sua Landing Page";
      case "produtos-digitais":
        return "produtos digitais";
      default:
        return "sua compra";
    }
  };

  const getValidDays = () => {
    const now = new Date();
    const validUntil = new Date(coupon.validUntil);
    const diffTime = validUntil.getTime() - now.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? diffDays : 0;
  };

  const handleCopyCoupon = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (err) {
      console.error("Erro ao copiar cupom:", err);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-zinc-800 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl">
        <div className="text-center">
          {/* Ícone de presente */}
          <div className="w-20 h-20 bg-gradient-to-r from-green-500 to-emerald-500 rounded-full flex items-center justify-center mx-auto mb-6">
            <Gift className="h-10 w-10 text-white" />
          </div>

          {/* Título */}
          <h3 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">
            🎉 Parabéns!
          </h3>

          <p className="text-zinc-600 dark:text-zinc-400 mb-6">
            Você ganhou um desconto especial de{" "}
            <span className="font-bold text-green-600 dark:text-green-400">
              {coupon.discount}%
            </span>{" "}
            para {getPageTypeLabel()}!
          </p>

          {/* Cupom */}
          <div className="bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-xl p-6 mb-6 border-2 border-dashed border-green-300 dark:border-green-600">
            <div className="text-sm text-zinc-600 dark:text-zinc-400 mb-2">
              Seu cupom de desconto:
            </div>
            <div className="text-2xl font-bold text-green-600 dark:text-green-400 mb-2 font-mono">
              {coupon.code}
            </div>
            <div className="text-sm text-zinc-500 dark:text-zinc-400">
              Válido por {getValidDays()}{" "}
              {getValidDays() === 1 ? "dia" : "dias"}
            </div>
          </div>

          {/* Botão de copiar */}
          <Button
            variant="outline"
            onClick={handleCopyCoupon}
            className="w-full mb-4"
          >
            {isCopied ? (
              <>
                <Check className="h-4 w-4 mr-2" />
                Copiado!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 mr-2" />
                Copiar Cupom
              </>
            )}
          </Button>

          {/* Botões de ação */}
          <div className="flex space-x-3">
            <Button variant="outline" onClick={onClose} className="flex-1">
              Fechar
            </Button>
            <Button
              variant="gradient"
              onClick={onUseCoupon}
              className="flex-1"
            >
              Usar Cupom
            </Button>
          </div>

          {/* Informações adicionais */}
          <div className="mt-6 text-xs text-zinc-500 dark:text-zinc-400">
            <p>• Cupom válido apenas para novos projetos</p>
            <p>• Desconto aplicado no valor final</p>
            <p>• Não cumulativo com outras promoções</p>
          </div>
        </div>
      </div>
    </div>
  );
}
