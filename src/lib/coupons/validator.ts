import type { GeneratedCoupon } from "./generator";

// Validação para E-commerce (WooCommerce/WordPress)
export async function validateEcommerceCoupon(
  couponCode: string,
  discount: number,
): Promise<{ valid: boolean; error?: string }> {
  try {
    const response = await fetch("/api/woocommerce/validate-coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: couponCode, discount }),
    });

    if (!response.ok) {
      return { valid: false, error: "Erro ao validar cupom" };
    }

    const data = await response.json();
    return { valid: data.valid, error: data.error };
  } catch (error) {
    console.error("Erro ao validar cupom WooCommerce:", error);
    return { valid: false, error: "Erro de conexão" };
  }
}

// Validação para Serviços/Produtos Digitais (Stripe)
export async function validateStripeCoupon(
  couponCode: string,
  discount: number,
  pageType: "servicos" | "produtos-digitais",
): Promise<{ valid: boolean; error?: string }> {
  try {
    const response = await fetch("/api/stripe/validate-coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: couponCode, discount, pageType }),
    });

    if (!response.ok) {
      return { valid: false, error: "Erro ao validar cupom" };
    }

    const data = await response.json();
    return { valid: data.valid, error: data.error };
  } catch (error) {
    console.error("Erro ao validar cupom Stripe:", error);
    return { valid: false, error: "Erro de conexão" };
  }
}

export async function validateCouponByType(
  coupon: GeneratedCoupon,
): Promise<{ valid: boolean; error?: string }> {
  if (coupon.pageType === "ecommerce") {
    return validateEcommerceCoupon(coupon.code, coupon.discount);
  } else {
    return validateStripeCoupon(coupon.code, coupon.discount, coupon.pageType);
  }
}
