"use client";

import { Suspense } from "react";
import { useHeaderHeight } from "@/hooks/useHeaderHeight";
import { ProductFilters } from "./ProductFilters";
import type { Product, Category } from "../types";

interface SidebarFiltersProps {
  products: Product[];
  categories: Category[];
}

export function SidebarFilters({ products, categories }: SidebarFiltersProps) {
  const headerHeight = useHeaderHeight();

  // Logs de debug removidos para evitar erros de conexão

  return (
    <div
      className="hidden lg:block w-72 xl:w-80 flex-shrink-0 overflow-hidden bg-gradient-to-b from-zinc-900 via-zinc-800 to-zinc-900 border-r border-zinc-700/50 shadow-2xl"
      style={{
        height: `calc(100vh - ${headerHeight}px)`,
        position: "sticky",
        top: `${headerHeight}px`,
      }}
    >
      <div className="h-full overflow-y-auto sidebar-scroll-left">
        <Suspense
          fallback={
            <div className="p-4 text-zinc-400">Carregando filtros...</div>
          }
        >
          <ProductFilters products={products} categories={categories} />
        </Suspense>
      </div>
    </div>
  );
}
