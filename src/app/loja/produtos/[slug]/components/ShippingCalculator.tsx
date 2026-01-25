"use client";

import { useState } from "react";
import { Truck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface ShippingCalculatorProps {
  productId: number;
}

interface ShippingOption {
  name: string;
  price: number;
  days: number;
  method_id?: string;
}

export function ShippingCalculator({ productId }: ShippingCalculatorProps) {
  const [cep, setCep] = useState("");
  const [shippingOptions, setShippingOptions] = useState<ShippingOption[]>([]);
  const [loadingShipping, setLoadingShipping] = useState(false);
  const [error, setError] = useState("");

  const formatCep = (value: string) => {
    const numbers = value.replace(/\D/g, "");
    if (numbers.length <= 5) return numbers;
    return `${numbers.slice(0, 5)}-${numbers.slice(5, 8)}`;
  };

  const calculateShipping = async () => {
    if (cep.replace(/\D/g, "").length !== 8) {
      setError("CEP deve ter 8 dígitos");
      return;
    }

    setLoadingShipping(true);
    setError("");
    setShippingOptions([]);

    try {
      const response = await fetch("/api/woocommerce/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          cep: cep.replace(/\D/g, ""),
          productId,
          quantity: 1,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Erro ao calcular frete");
      }

      const data = await response.json();

      if (data.success && data.shippingOptions) {
        setShippingOptions(data.shippingOptions);
      } else {
        throw new Error("Resposta inválida da API");
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Erro ao calcular frete. Tente novamente.",
      );
      console.error("Erro ao calcular frete:", err);
    } finally {
      setLoadingShipping(false);
    }
  };

  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 mb-4">
        <Truck className="h-5 w-5 text-cyan-600" />
        <h4 className="text-base font-bold text-zinc-900">Calcular Frete</h4>
      </div>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="00000-000"
            value={formatCep(cep)}
            onChange={(e) => {
              const value = e.target.value.replace(/\D/g, "").slice(0, 8);
              setCep(value);
              setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                calculateShipping();
              }
            }}
            className="flex-1 px-4 py-3 rounded-lg bg-white border-2 border-cyan-200 text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-cyan-500"
            maxLength={9}
          />
          <Button
            onClick={calculateShipping}
            disabled={cep.replace(/\D/g, "").length !== 8 || loadingShipping}
            className="px-6 py-3 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-semibold border-0"
          >
            {loadingShipping ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Calcular"
            )}
          </Button>
        </div>
        {error && (
          <p className="text-sm text-red-500 bg-red-50 p-2 rounded-lg">
            {error}
          </p>
        )}
        {shippingOptions.length > 0 && (
          <div className="space-y-2 mt-4">
            {shippingOptions.map((option, idx) => (
              <div
                key={idx}
                className="flex justify-between items-center p-4 bg-gradient-to-r from-cyan-50 to-cyan-100/50 rounded-xl border-2 border-cyan-200 hover:border-cyan-300 hover:shadow-md transition-all"
              >
                <div>
                  <span className="text-zinc-900 font-bold text-base">
                    {option.name}
                  </span>
                  <p className="text-xs text-zinc-600 mt-1">
                    {option.days}{" "}
                    {option.days === 1 ? "dia útil" : "dias úteis"}
                  </p>
                </div>
                <span className="text-cyan-600 font-bold text-lg">
                  R$ {option.price.toFixed(2).replace(".", ",")}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
