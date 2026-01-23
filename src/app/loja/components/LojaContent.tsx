"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { ProductFilters } from "./ProductFilters";
import { ProductsList } from "./ProductsList";
import { useProducts } from "./ProductsContext";
import { useHeaderHeight } from "@/hooks/useHeaderHeight";
import type { Product, Category } from "../types";

type SortOption =
  | "default"
  | "price-asc"
  | "price-desc"
  | "name-asc"
  | "name-desc"
  | "bestseller"
  | "newest"
  | "on-sale";

interface LojaContentProps {
  products: Product[];
  categories: Category[];
  showFiltersOnly?: boolean;
  showProductsOnly?: boolean;
}

export function LojaContent({
  products,
  categories,
  showFiltersOnly,
  showProductsOnly,
}: LojaContentProps) {
  const searchParams = useSearchParams();
  const [localFilteredProducts, setLocalFilteredProducts] = useState(products);
  const [sortOption, setSortOption] = useState<SortOption>("default");
  const filterContainerRef = useRef<HTMLDivElement>(null);
  const headerHeight = useHeaderHeight();

  // Tentar usar contexto se disponível
  let filteredProducts = localFilteredProducts;
  let setFilteredProductsContext: ((products: Product[]) => void) | null = null;
  try {
    const context = useProducts();
    filteredProducts = context.filteredProducts;
    setFilteredProductsContext = context.setFilteredProducts;
  } catch {
    // Contexto não disponível, usar estado local
    filteredProducts = localFilteredProducts;
  }

  // Ler parâmetros da URL
  useEffect(() => {
    const search = searchParams.get("search");
    const categoria = searchParams.get("categoria");

    if (search || categoria) {
      let filtered = products;

      if (search) {
        filtered = filtered.filter((p) =>
          p.name.toLowerCase().includes(search.toLowerCase()),
        );
      }

      if (categoria) {
        const category = categories.find((c) => c.slug === categoria);
        if (category) {
          filtered = filtered.filter((p) =>
            p.categories.some((c) => c.id === category.id),
          );
        }
      }

      setLocalFilteredProducts(filtered);
      if (setFilteredProductsContext) {
        setFilteredProductsContext(filtered);
      }
    } else {
      setLocalFilteredProducts(products);
      if (setFilteredProductsContext) {
        setFilteredProductsContext(products);
      }
    }
  }, [searchParams, products, categories, setFilteredProductsContext]);

  // Função para atualizar produtos filtrados
  const setFilteredProducts = (filtered: Product[]) => {
    setLocalFilteredProducts(filtered);
    if (setFilteredProductsContext) {
      setFilteredProductsContext(filtered);
    }
  };

  // Ordenar produtos
  const sortedProducts = useMemo(() => {
    const productsToSort = [...filteredProducts];

    switch (sortOption) {
      case "price-asc":
        return productsToSort.sort((a, b) => {
          const priceA = parseFloat(a.sale_price || a.price || "0");
          const priceB = parseFloat(b.sale_price || b.price || "0");
          return priceA - priceB;
        });
      case "price-desc":
        return productsToSort.sort((a, b) => {
          const priceA = parseFloat(a.sale_price || a.price || "0");
          const priceB = parseFloat(b.sale_price || b.price || "0");
          return priceB - priceA;
        });
      case "name-asc":
        return productsToSort.sort((a, b) => a.name.localeCompare(b.name));
      case "name-desc":
        return productsToSort.sort((a, b) => b.name.localeCompare(a.name));
      case "bestseller":
        return productsToSort.sort((a, b) => {
          const aIsBestseller =
            a.meta_data?.some(
              (m) => m.key === "_is_bestseller" && m.value === "yes",
            ) ||
            a.tags?.some((t) => t.name.toLowerCase().includes("mais vendido"));
          const bIsBestseller =
            b.meta_data?.some(
              (m) => m.key === "_is_bestseller" && m.value === "yes",
            ) ||
            b.tags?.some((t) => t.name.toLowerCase().includes("mais vendido"));
          if (aIsBestseller && !bIsBestseller) return -1;
          if (!aIsBestseller && bIsBestseller) return 1;
          return 0;
        });
      case "newest":
        return productsToSort.sort((a, b) => {
          const dateA = a.date_created ? new Date(a.date_created).getTime() : 0;
          const dateB = b.date_created ? new Date(b.date_created).getTime() : 0;
          return dateB - dateA;
        });
      case "on-sale":
        return productsToSort.sort((a, b) => {
          if (a.on_sale && !b.on_sale) return -1;
          if (!a.on_sale && b.on_sale) return 1;
          return 0;
        });
      default:
        return productsToSort;
    }
  }, [filteredProducts, sortOption]);

  // Instrumentação para verificar layout do container de filtros
  useEffect(() => {
    if (filterContainerRef.current && typeof window !== "undefined") {
      const el = filterContainerRef.current;
      const rect = el.getBoundingClientRect();
      const computedStyle = window.getComputedStyle(el);
      const header = document.querySelector("header");
      const headerRect = header?.getBoundingClientRect();
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "LojaContent.tsx:useEffect",
            message: "Filter container rendered - checking layout",
            data: {
              position: computedStyle.position,
              top: computedStyle.top,
              height: computedStyle.height,
              width: computedStyle.width,
              rectTop: rect.top,
              rectHeight: rect.height,
              classes: el.className,
              headerHeight: headerRect?.height || 0,
              calculatedHeaderHeight: headerHeight,
              headerTop: headerRect?.top || 0,
              viewportHeight: window.innerHeight,
              expectedTop: `${headerHeight}px`,
              isLgBreakpoint: window.innerWidth >= 1024,
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "B",
          }),
        },
      ).catch(() => {});
      // #endregion
    }
  }, [sortedProducts, headerHeight]);

  // Se mostrar apenas filtros (na sidebar)
  if (showFiltersOnly) {
    return (
      <ProductFilters
        products={products}
        categories={categories}
        onFilterChange={setFilteredProducts}
      />
    );
  }

  // Se mostrar apenas produtos (no conteúdo principal)
  if (showProductsOnly) {
    return (
      <div className="w-full">
        {/* Toolbar de Ordenação e Visualização */}
        <div className="mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 bg-white rounded-lg border-2 border-zinc-200 shadow-sm">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-zinc-700">
              Ordenar por:
            </span>
            <select
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
              className="px-3 py-2 border-2 border-zinc-300 rounded-lg bg-white text-zinc-900 font-medium focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
            >
              <option value="default">Padrão</option>
              <option value="price-asc">Preço: Menor para Maior</option>
              <option value="price-desc">Preço: Maior para Menor</option>
              <option value="name-asc">Nome: A-Z</option>
              <option value="name-desc">Nome: Z-A</option>
              <option value="bestseller">Mais Vendidos</option>
              <option value="newest">Mais Recentes</option>
              <option value="on-sale">Em Oferta</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-700">
              {sortedProducts.length}{" "}
              {sortedProducts.length === 1 ? "produto" : "produtos"}
            </span>
          </div>
        </div>
        <ProductsList products={sortedProducts} />
      </div>
    );
  }

  // Layout padrão (para mobile ou fallback)
  return (
    <div className="flex flex-col lg:flex-row gap-4 lg:gap-6 w-full">
      {/* Sidebar de Filtros - Ajustado para melhor encaixe */}
      <div
        className="w-full lg:w-72 xl:w-80 flex-shrink-0 lg:sticky lg:self-start"
        style={{
          ...(typeof window !== "undefined" && window.innerWidth >= 1024
            ? {
                top: `${headerHeight}px`,
                height: `calc(100vh - ${headerHeight}px)`,
              }
            : {}),
        }}
        ref={filterContainerRef}
      >
        <ProductFilters
          products={products}
          categories={categories}
          onFilterChange={setFilteredProducts}
        />
      </div>

      {/* Área de Produtos */}
      <div className="flex-1 w-full min-w-0">
        {/* Toolbar de Ordenação */}
        <div className="mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 bg-white rounded-lg border-2 border-zinc-200 shadow-sm">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-zinc-700">
              Ordenar por:
            </span>
            <select
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
              className="px-3 py-2 border-2 border-zinc-300 rounded-lg bg-white text-zinc-900 font-medium focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500"
            >
              <option value="default">Padrão</option>
              <option value="price-asc">Preço: Menor para Maior</option>
              <option value="price-desc">Preço: Maior para Menor</option>
              <option value="name-asc">Nome: A-Z</option>
              <option value="name-desc">Nome: Z-A</option>
              <option value="bestseller">Mais Vendidos</option>
              <option value="newest">Mais Recentes</option>
              <option value="on-sale">Em Oferta</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-zinc-700">
              {sortedProducts.length}{" "}
              {sortedProducts.length === 1 ? "produto" : "produtos"}
            </span>
          </div>
        </div>
        <ProductsList products={sortedProducts} />
      </div>
    </div>
  );
}
