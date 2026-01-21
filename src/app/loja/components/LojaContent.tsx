"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ProductFilters } from "./ProductFilters";
import { ProductsList } from "./ProductsList";
import { useProducts } from "./ProductsContext";
import type { Product, Category } from "../types";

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
        <ProductsList products={filteredProducts} />
      </div>
    );
  }

  // Para mobile, usar produtos locais
  const productsToShow = showProductsOnly
    ? filteredProducts
    : localFilteredProducts;

  // Layout padrão (para mobile ou fallback)
  return (
    <div className="flex flex-col lg:flex-row gap-6 w-full">
      {/* Sidebar de Filtros - Mobile */}
      <div className="w-full lg:w-72 xl:w-80 flex-shrink-0 lg:sticky lg:top-16 lg:self-start lg:h-[calc(100vh-4rem)]">
        <ProductFilters
          products={products}
          categories={categories}
          onFilterChange={setFilteredProducts}
        />
      </div>

      {/* Área de Produtos */}
      <div className="flex-1 w-full min-w-0">
        <ProductsList products={productsToShow} />
      </div>
    </div>
  );
}
