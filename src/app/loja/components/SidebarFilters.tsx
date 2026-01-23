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

  // #region agent log
  if (typeof window !== "undefined") {
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "SidebarFilters.tsx:render",
        message: "SidebarFilters rendered",
        data: {
          headerHeight,
          top: `${headerHeight}px`,
          height: `calc(100vh - ${headerHeight}px)`,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "D",
      }),
    }).catch(() => {});
  }
  // #endregion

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
