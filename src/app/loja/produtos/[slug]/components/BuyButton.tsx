"use client";

import { Button } from "@/components/ui/Button";
import { ShoppingCart, Loader2 } from "lucide-react";
import { useState } from "react";

interface BuyButtonProps {
  productId: number;
  variationId?: number;
  quantity?: number;
  className?: string;
  children?: React.ReactNode;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
}

export function BuyButton({
  productId,
  variationId,
  quantity = 1,
  className,
  children,
  disabled = false,
  size = "lg",
}: BuyButtonProps) {
  const [loading, setLoading] = useState(false);

  const handleBuy = async () => {
    if (disabled) return;

    setLoading(true);

    try {
      // Buscar URL do WooCommerce via API
      const response = await fetch("/api/woocommerce/checkout-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          productId,
          variationId: variationId || null,
          quantity,
        }),
      });

      const data = await response.json();

      if (data.error) {
        console.error("Erro ao obter URL de checkout:", data.error);
        alert("Erro ao processar compra. Tente novamente.");
        setLoading(false);
        return;
      }

      // Usar carrinho primeiro (mais confiável no WooCommerce)
      // O usuário pode clicar em "Finalizar Compra" no carrinho
      if (data.cart_url) {
        window.location.href = data.cart_url;
      } else if (data.checkout_url) {
        // Fallback para checkout se carrinho não estiver disponível
        window.location.href = data.checkout_url;
      } else {
        throw new Error("URL de checkout não retornada");
      }
    } catch (error) {
      console.error("Erro ao processar compra:", error);
      alert(
        "Erro ao processar compra. Verifique se o WooCommerce está configurado corretamente.",
      );
      setLoading(false);
    }
  };

  return (
    <Button
      variant="gradient"
      size={size}
      className={className}
      onClick={handleBuy}
      disabled={loading || disabled}
    >
      {loading ? (
        <>
          <Loader2 className="h-5 w-5 mr-2 animate-spin" />
          Processando...
        </>
      ) : (
        <>
          <ShoppingCart className="h-5 w-5 mr-2" />
          {children || "Comprar Agora"}
        </>
      )}
    </Button>
  );
}
