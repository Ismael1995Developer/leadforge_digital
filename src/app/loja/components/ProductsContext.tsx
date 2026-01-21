"use client";

import { createContext, useContext, useState, ReactNode } from "react";
import type { Product } from "../types";

interface ProductsContextType {
  filteredProducts: Product[];
  setFilteredProducts: (products: Product[]) => void;
}

const ProductsContext = createContext<ProductsContextType | undefined>(
  undefined,
);

export function ProductsProvider({
  children,
  initialProducts,
}: {
  children: ReactNode;
  initialProducts: Product[];
}) {
  const [filteredProducts, setFilteredProducts] =
    useState<Product[]>(initialProducts);

  return (
    <ProductsContext.Provider value={{ filteredProducts, setFilteredProducts }}>
      {children}
    </ProductsContext.Provider>
  );
}

export function useProducts() {
  const context = useContext(ProductsContext);
  if (context === undefined) {
    throw new Error("useProducts must be used within a ProductsProvider");
  }
  return context;
}
