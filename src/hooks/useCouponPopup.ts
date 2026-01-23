"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  checkCouponEligibility,
  markCouponAsShown,
  markCouponAsUsed,
  isCouponShown,
  isCouponUsed,
} from "@/lib/coupons/generator";
import { trackPageView } from "@/lib/tracking/userInteractions";
import type { PageType } from "@/lib/tracking/userInteractions";
import type { GeneratedCoupon } from "@/lib/coupons/generator";

export function useCouponPopup() {
  const [showPopup, setShowPopup] = useState(false);
  const [generatedCoupon, setGeneratedCoupon] =
    useState<GeneratedCoupon | null>(null);
  const pathname = usePathname();

  // Determinar tipo de página
  const getPageType = (): PageType | null => {
    if (!pathname) return null;
    if (pathname.startsWith("/loja")) return "ecommerce";
    if (pathname.startsWith("/servicos")) return "servicos";
    if (pathname.startsWith("/produtos-digitais")) return "produtos-digitais";
    return null;
  };

  useEffect(() => {
    const pageType = getPageType();
    if (!pageType) return;

    // Track page view
    trackPageView(pageType, pathname || "");

    // Verificar se já existe um cupom ativo para esta página
    if (typeof window !== "undefined") {
      const activeCoupon = localStorage.getItem(`activeCoupon_${pageType}`);
      if (activeCoupon) {
        try {
          const coupon = JSON.parse(activeCoupon);
          const validUntil = new Date(coupon.validUntil);

          // Verificar se cupom já foi usado
          if (isCouponUsed(coupon.code)) {
            // Cupom já foi usado, não mostrar
            return;
          }

          // Verificar se cupom já foi mostrado
          if (isCouponShown(coupon.code)) {
            // Cupom já foi mostrado uma vez, não mostrar novamente
            return;
          }

          if (validUntil > new Date()) {
            // Cupom ainda válido e não foi mostrado/usado, mostrar popup
            setGeneratedCoupon(coupon);
            setShowPopup(true);
            // Marcar como mostrado
            markCouponAsShown(coupon.code);
            return;
          } else {
            // Cupom expirado, remover
            localStorage.removeItem(`activeCoupon_${pageType}`);
          }
        } catch {
          // Ignorar erro de parsing
        }
      }
    }

    // Verificar elegibilidade após um delay
    const timer = setTimeout(() => {
      const { eligible, generatedCoupon: coupon } =
        checkCouponEligibility(pageType);
      if (eligible && coupon) {
        // Verificar se já foi mostrado ou usado antes de mostrar
        if (!isCouponShown(coupon.code) && !isCouponUsed(coupon.code)) {
          setGeneratedCoupon(coupon);
          setShowPopup(true);
          // Marcar como mostrado
          markCouponAsShown(coupon.code);
        }
      }
    }, 2000); // Delay de 2 segundos

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const handleClose = () => {
    setShowPopup(false);
  };

  const handleUseCoupon = async () => {
    if (!generatedCoupon) return;

    // Marcar cupom como usado (não pode ser usado novamente)
    markCouponAsUsed(generatedCoupon.code);

    // Informar WordPress sobre o uso do cupom
    try {
      await fetch("/api/woocommerce/coupon-used", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          couponCode: generatedCoupon.code,
          discount: generatedCoupon.discount,
          pageType: generatedCoupon.pageType,
        }),
      });
    } catch (error) {
      console.error("Erro ao informar WordPress sobre uso do cupom:", error);
    }

    // Redirecionar para página de produtos descontinuados (apenas para e-commerce)
    const pageType = generatedCoupon.pageType;
    if (pageType === "ecommerce") {
      // Redirecionar para página de produtos descontinuados com cupom
      window.location.href = `/loja/produtos-descontinuados?coupon=${generatedCoupon.code}`;
    } else if (pageType === "servicos") {
      window.location.href = `/servicos/checkout?coupon=${generatedCoupon.code}`;
    } else if (pageType === "produtos-digitais") {
      window.location.href = `/produtos-digitais/checkout?coupon=${generatedCoupon.code}`;
    }
  };

  return {
    showPopup,
    generatedCoupon,
    handleClose,
    handleUseCoupon,
  };
}
