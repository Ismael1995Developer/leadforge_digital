"use client";

import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { checkCouponEligibility } from "@/lib/coupons/generator";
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
          if (validUntil > new Date()) {
            // Cupom ainda válido, mostrar popup
            setGeneratedCoupon(coupon);
            setShowPopup(true);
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
        setGeneratedCoupon(coupon);
        setShowPopup(true);
      }
    }, 2000); // Delay de 2 segundos

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const handleClose = () => {
    setShowPopup(false);
  };

  const handleUseCoupon = () => {
    if (!generatedCoupon) return;

    // Redirecionar para checkout com cupom
    const pageType = generatedCoupon.pageType;
    if (pageType === "ecommerce") {
      window.location.href = `/loja/checkout?coupon=${generatedCoupon.code}`;
    } else if (pageType === "servicos") {
      window.location.href = `/servicos/checkout?coupon=${generatedCoupon.code}`;
    } else if (pageType === "produtos-digitais") {
      // Assumindo que existe uma página de checkout para produtos digitais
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
