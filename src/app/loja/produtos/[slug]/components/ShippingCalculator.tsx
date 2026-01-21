"use client";

import { useState } from "react";
import { Truck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface ShippingCalculatorProps {
  productId: number;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function ShippingCalculator({ productId }: ShippingCalculatorProps) {
  const [cep, setCep] = useState("");
  const [shippingOptions, setShippingOptions] = useState<
    Array<{ name: string; price: number; days: number }>
  >([]);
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

    // Simular cálculo de frete (futuro: integrar com API do WooCommerce)
    setTimeout(() => {
      setShippingOptions([
        { name: "PAC", price: 15.9, days: 10 },
        { name: "SEDEX", price: 25.9, days: 5 },
        { name: "SEDEX 10", price: 35.9, days: 1 },
      ]);
      setLoadingShipping(false);
    }, 1500);
  };

  return (
    <div className="border-t border-zinc-200 pt-6 mt-6">
      <div className="flex items-center gap-2 mb-3">
        <Truck className="h-5 w-5 text-orange-500" />
        <h3 className="text-lg font-semibold text-zinc-900">Calcular Frete</h3>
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
            className="flex-1 px-3 py-2 rounded-lg bg-white border border-zinc-300 text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
            maxLength={9}
          />
          <Button
            onClick={calculateShipping}
            disabled={cep.replace(/\D/g, "").length !== 8 || loadingShipping}
            variant="outline"
            className="border-orange-500 text-orange-500 hover:bg-orange-500 hover:text-white"
          >
            {loadingShipping ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Calcular"
            )}
          </Button>
        </div>
        {error && <p className="text-sm text-red-500">{error}</p>}
        {shippingOptions.length > 0 && (
          <div className="space-y-2 mt-4">
            {shippingOptions.map((option, idx) => (
              <div
                key={idx}
                className="flex justify-between items-center p-3 bg-orange-50 rounded-lg border border-orange-200"
              >
                <div>
                  <span className="text-zinc-900 font-medium">
                    {option.name}
                  </span>
                  <p className="text-xs text-zinc-600">
                    {option.days}{" "}
                    {option.days === 1 ? "dia útil" : "dias úteis"}
                  </p>
                </div>
                <span className="text-orange-500 font-bold">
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
