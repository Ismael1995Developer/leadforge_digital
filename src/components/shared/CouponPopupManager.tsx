"use client";

import { CouponPopup } from "./CouponPopup";
import { useCouponPopup } from "@/hooks/useCouponPopup";

export function CouponPopupManager() {
  const { showPopup, generatedCoupon, handleClose, handleUseCoupon } =
    useCouponPopup();

  if (!showPopup || !generatedCoupon) {
    return null;
  }

  return (
    <CouponPopup
      isOpen={showPopup}
      onClose={handleClose}
      onUseCoupon={handleUseCoupon}
      coupon={generatedCoupon}
    />
  );
}
