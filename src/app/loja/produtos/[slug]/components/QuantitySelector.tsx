"use client";

import { useState } from "react";
import { Minus, Plus, ShoppingCart } from "lucide-react";

interface QuantitySelectorProps {
  min?: number;
  max?: number;
  defaultValue?: number;
  onChange?: (quantity: number) => void;
  stockQuantity?: number | null;
  showStockInfo?: boolean;
}

export function QuantitySelector({
  min = 1,
  max = 999,
  defaultValue = 1,
  onChange,
  stockQuantity,
  showStockInfo = true,
}: QuantitySelectorProps) {
  const [quantity, setQuantity] = useState(defaultValue);

  const handleDecrease = () => {
    if (quantity > min) {
      const newQuantity = quantity - 1;
      setQuantity(newQuantity);
      onChange?.(newQuantity);
    }
  };

  const handleIncrease = () => {
    if (quantity < max) {
      const newQuantity = quantity + 1;
      setQuantity(newQuantity);
      onChange?.(newQuantity);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value) || min;
    const clampedValue = Math.max(min, Math.min(max, value));
    setQuantity(clampedValue);
    onChange?.(clampedValue);
  };

  const availableStock =
    stockQuantity !== null && stockQuantity !== undefined
      ? stockQuantity
      : max !== undefined
        ? max
        : 999;
  const isLowStock = availableStock <= 10 && availableStock > 0;

  return (
    <div className="space-y-3">
      {/* Seletor de Quantidade Moderno */}
      <div className="bg-gradient-to-br from-white to-zinc-50 rounded-xl border-2 border-zinc-200 p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <label className="text-base font-bold text-zinc-900 flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-orange-500" />
            Quantidade
          </label>
          {showStockInfo && stockQuantity !== null && (
            <span
              className={`text-xs font-semibold px-2 py-1 rounded-full ${
                isLowStock
                  ? "bg-yellow-100 text-yellow-700"
                  : "bg-green-100 text-green-700"
              }`}
            >
              {stockQuantity} disponível{stockQuantity !== 1 ? "is" : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center border-2 border-orange-300 rounded-xl overflow-hidden bg-white shadow-sm hover:shadow-md transition-shadow">
            <button
              type="button"
              onClick={handleDecrease}
              disabled={quantity <= min}
              className="px-5 py-3 bg-gradient-to-br from-orange-50 to-orange-100 hover:from-orange-100 hover:to-orange-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:from-orange-50 disabled:hover:to-orange-100"
            >
              <Minus className="h-5 w-5 text-orange-600" />
            </button>
            <input
              type="number"
              min={min}
              max={max}
              value={quantity}
              onChange={handleInputChange}
              className="w-20 text-center border-x-2 border-orange-300 py-3 text-lg font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 bg-white"
            />
            <button
              type="button"
              onClick={handleIncrease}
              disabled={quantity >= max}
              className="px-5 py-3 bg-gradient-to-br from-orange-50 to-orange-100 hover:from-orange-100 hover:to-orange-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:from-orange-50 disabled:hover:to-orange-100"
            >
              <Plus className="h-5 w-5 text-orange-600" />
            </button>
          </div>

          {/* Informação de estoque baixo */}
          {isLowStock && (
            <div className="flex-1 bg-yellow-50 border border-yellow-200 rounded-lg p-2">
              <p className="text-xs text-yellow-700 font-semibold">
                ⚠️ Últimas unidades!
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
