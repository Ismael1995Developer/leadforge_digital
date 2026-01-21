"use client";

import { useState, useMemo, useEffect } from "react";
import { useProducts } from "./ProductsContext";
import {
  Filter,
  X,
  Search,
  Star,
  DollarSign,
  Tag,
  Package,
  TrendingUp,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import type { Product } from "../types";

interface ProductFiltersProps {
  products: Product[];
  categories: Array<{ id: number; name: string; slug: string; count: number }>;
  onFilterChange?: (filteredProducts: Product[]) => void;
}

export function ProductFilters({
  products,
  categories,
  onFilterChange,
}: ProductFiltersProps) {
  let setFilteredProductsContext: ((products: Product[]) => void) | null = null;
  try {
    const context = useProducts();
    setFilteredProductsContext = context.setFilteredProducts;
  } catch {
    // Contexto não disponível, continuar sem ele
  }

  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<number[]>([]);

  // Ler busca da URL
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const search = params.get("search");
      const categoria = params.get("categoria");

      if (search) {
        setSearchTerm(search);
      }

      if (categoria) {
        const category = categories.find((c) => c.slug === categoria);
        if (category) {
          setSelectedCategories([category.id]);
        }
      }
    }
  }, [categories]);
  const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 10000]);
  const [minRating, setMinRating] = useState(0);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [onSaleOnly, setOnSaleOnly] = useState(false);
  const [newProductsOnly, setNewProductsOnly] = useState(false);

  // Calcular range de preços
  const priceRangeData = useMemo(() => {
    if (products.length === 0) return { min: 0, max: 10000 };
    const prices = products
      .map((p) => parseFloat(p.sale_price || p.price || "0"))
      .filter((p) => !isNaN(p));
    return {
      min: Math.floor(Math.min(...prices, 0)),
      max: Math.ceil(Math.max(...prices, 10000)),
    };
  }, [products]);

  // Inicializar priceRange quando priceRangeData mudar
  useEffect(() => {
    if (priceRangeData.min !== 0 || priceRangeData.max !== 10000) {
      setPriceRange([priceRangeData.min, priceRangeData.max]);
    }
  }, [priceRangeData]);

  // Extrair marcas dos atributos/tags
  const brands = useMemo(() => {
    const brandSet = new Set<string>();
    products.forEach((product) => {
      // Buscar marca em attributes
      const brandAttr = product.attributes?.find(
        (attr) =>
          attr.name.toLowerCase() === "marca" ||
          attr.name.toLowerCase() === "brand" ||
          attr.name.toLowerCase() === "fabricante" ||
          attr.name.toLowerCase() === "manufacturer",
      );
      if (brandAttr?.options) {
        brandAttr.options.forEach((opt) => brandSet.add(opt));
      }
      // Buscar marca em tags
      product.tags?.forEach((tag) => {
        if (
          tag.name.toLowerCase().includes("marca") ||
          tag.name.toLowerCase().includes("brand")
        ) {
          brandSet.add(tag.name);
        }
      });
    });
    return Array.from(brandSet).sort();
  }, [products]);

  // Aplicar filtros
  const filteredProducts = useMemo(() => {
    return products.filter((product) => {
      // Busca por nome
      if (
        searchTerm &&
        !product.name.toLowerCase().includes(searchTerm.toLowerCase())
      ) {
        return false;
      }

      // Filtro de categoria
      if (selectedCategories.length > 0) {
        const productCategoryIds = product.categories?.map((c) => c.id) || [];
        if (!selectedCategories.some((id) => productCategoryIds.includes(id))) {
          return false;
        }
      }

      // Filtro de marca
      if (selectedBrands.length > 0) {
        let hasBrand = false;
        const brandAttr = product.attributes?.find(
          (attr) =>
            attr.name.toLowerCase() === "marca" ||
            attr.name.toLowerCase() === "brand" ||
            attr.name.toLowerCase() === "fabricante",
        );
        if (brandAttr?.options) {
          hasBrand = brandAttr.options.some((opt) =>
            selectedBrands.includes(opt),
          );
        }
        if (!hasBrand) {
          const brandTag = product.tags?.find((tag) =>
            selectedBrands.some((brand) =>
              tag.name.toLowerCase().includes(brand.toLowerCase()),
            ),
          );
          if (!brandTag) return false;
        }
      }

      // Filtro de preço
      const productPrice = parseFloat(
        product.sale_price || product.price || "0",
      );
      if (
        isNaN(productPrice) ||
        productPrice < priceRange[0] ||
        productPrice > priceRange[1]
      ) {
        return false;
      }

      // Filtro de avaliação (se disponível)
      if (minRating > 0 && (!product.rating || product.rating < minRating)) {
        return false;
      }

      // Filtro de estoque
      if (inStockOnly && product.stock_status !== "instock") {
        return false;
      }

      // Filtro de promoção
      if (onSaleOnly && !product.on_sale) {
        return false;
      }

      // Filtro de produtos novos
      if (newProductsOnly) {
        const getMetaValue = (key: string): string | null => {
          const meta = product.meta_data?.find((m) => m.key === key);
          return meta ? String(meta.value) : null;
        };
        const isNewProduct =
          getMetaValue("_is_new_product") === "yes" ||
          getMetaValue("_is_new") === "yes" ||
          (product.date_created
            ? new Date(product.date_created) >
              new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
            : false);
        if (!isNewProduct) return false;
      }

      return true;
    });
  }, [
    products,
    searchTerm,
    selectedCategories,
    selectedBrands,
    priceRange,
    minRating,
    inStockOnly,
    onSaleOnly,
    newProductsOnly,
  ]);

  // Notificar mudanças
  useEffect(() => {
    if (setFilteredProductsContext) {
      setFilteredProductsContext(filteredProducts);
    }
    if (onFilterChange) {
      onFilterChange(filteredProducts);
    }
  }, [filteredProducts, onFilterChange, setFilteredProductsContext]);

  const clearFilters = () => {
    setSearchTerm("");
    setSelectedCategories([]);
    setSelectedBrands([]);
    setPriceRange([priceRangeData.min, priceRangeData.max]);
    setMinRating(0);
    setInStockOnly(false);
    setOnSaleOnly(false);
    setNewProductsOnly(false);
  };

  const hasActiveFilters =
    searchTerm ||
    selectedCategories.length > 0 ||
    selectedBrands.length > 0 ||
    priceRange[0] !== priceRangeData.min ||
    priceRange[1] !== priceRangeData.max ||
    minRating > 0 ||
    inStockOnly ||
    onSaleOnly ||
    newProductsOnly;

  const activeFiltersCount = [
    searchTerm ? 1 : 0,
    selectedCategories.length,
    selectedBrands.length,
    priceRange[0] !== priceRangeData.min || priceRange[1] !== priceRangeData.max
      ? 1
      : 0,
    minRating > 0 ? 1 : 0,
    inStockOnly ? 1 : 0,
    onSaleOnly ? 1 : 0,
    newProductsOnly ? 1 : 0,
  ].reduce((a, b) => a + b, 0);

  return (
    <>
      {/* Botão Mobile - Toggle Filters */}
      <div className="lg:hidden mb-4">
        <Button
          variant="outline"
          className="w-full flex items-center justify-center gap-2 border-blue-600 text-blue-600 hover:bg-blue-50"
          onClick={() => setIsOpen(!isOpen)}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
          {hasActiveFilters && (
            <span className="bg-orange-500 text-white text-xs font-bold rounded-full h-5 w-5 flex items-center justify-center">
              {activeFiltersCount}
            </span>
          )}
        </Button>
      </div>

      {/* Sidebar de Filtros - Fixa, não rola com o scroll */}
      <aside
        className={`
          fixed lg:relative left-0 z-40
          h-[calc(100vh-3.5rem)] lg:h-full
          w-80 max-w-[90vw] lg:w-full
          bg-blue-900 text-white
          transform transition-transform duration-300 ease-in-out
          overflow-hidden
          ${isOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
          shadow-xl lg:shadow-none
        `}
      >
        <Card className="h-full bg-transparent border-0 rounded-none flex flex-col">
          <CardHeader className="sticky top-0 bg-blue-900 z-10 border-b border-blue-800 p-4 flex-shrink-0">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold flex items-center gap-2">
                <Filter className="h-5 w-5" />
                Filtros
              </h3>
              <div className="flex items-center gap-2">
                {hasActiveFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearFilters}
                    className="text-white hover:bg-blue-800 text-xs"
                  >
                    Limpar
                  </Button>
                )}
                <button
                  onClick={() => setIsOpen(false)}
                  className="lg:hidden p-1 rounded hover:bg-blue-800"
                  aria-label="Fechar filtros"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-4 space-y-6 flex-1 overflow-y-auto">
            {/* Busca por Nome */}
            <div>
              <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                <Search className="h-4 w-4" />
                Buscar Produto
              </label>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Digite o nome do produto..."
                className="w-full px-3 py-2 rounded-lg bg-blue-800/50 border border-blue-700 text-white placeholder:text-blue-300 focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            {/* Filtro de Preço */}
            <div>
              <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                <DollarSign className="h-4 w-4" />
                Faixa de Preço
              </label>
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[0]}
                    onChange={(e) =>
                      setPriceRange([Number(e.target.value), priceRange[1]])
                    }
                    className="w-full px-2 py-1.5 rounded bg-blue-800/50 border border-blue-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                    placeholder="Mín"
                  />
                  <span className="text-blue-300">-</span>
                  <input
                    type="number"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[1]}
                    onChange={(e) =>
                      setPriceRange([priceRange[0], Number(e.target.value)])
                    }
                    className="w-full px-2 py-1.5 rounded bg-blue-800/50 border border-blue-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                    placeholder="Máx"
                  />
                </div>
                <div className="space-y-2">
                  <input
                    type="range"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[0]}
                    onChange={(e) =>
                      setPriceRange([Number(e.target.value), priceRange[1]])
                    }
                    className="w-full h-2 bg-blue-800 rounded-lg appearance-none cursor-pointer accent-orange-500"
                  />
                  <input
                    type="range"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[1]}
                    onChange={(e) =>
                      setPriceRange([priceRange[0], Number(e.target.value)])
                    }
                    className="w-full h-2 bg-blue-800 rounded-lg appearance-none cursor-pointer accent-orange-500"
                  />
                </div>
                <div className="flex justify-between text-xs text-blue-300">
                  <span>
                    R${" "}
                    {priceRange[0].toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <span>
                    R${" "}
                    {priceRange[1].toLocaleString("pt-BR", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              </div>
            </div>

            {/* Filtro de Categoria */}
            {categories.length > 0 && (
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                  <Tag className="h-4 w-4" />
                  Categorias
                </label>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {categories.map((category) => (
                    <label
                      key={category.id}
                      className="flex items-center gap-2 p-2 rounded hover:bg-blue-800/50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedCategories.includes(category.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedCategories([
                              ...selectedCategories,
                              category.id,
                            ]);
                          } else {
                            setSelectedCategories(
                              selectedCategories.filter(
                                (id) => id !== category.id,
                              ),
                            );
                          }
                        }}
                        className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                      />
                      <span className="text-sm flex-1">{category.name}</span>
                      <span className="text-xs text-blue-300">
                        ({category.count})
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Filtro de Marca */}
            {brands.length > 0 && (
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                  <Package className="h-4 w-4" />
                  Marca
                </label>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {brands.map((brand) => (
                    <label
                      key={brand}
                      className="flex items-center gap-2 p-2 rounded hover:bg-blue-800/50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedBrands.includes(brand)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedBrands([...selectedBrands, brand]);
                          } else {
                            setSelectedBrands(
                              selectedBrands.filter((b) => b !== brand),
                            );
                          }
                        }}
                        className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                      />
                      <span className="text-sm">{brand}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Filtro de Avaliação */}
            <div>
              <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                <Star className="h-4 w-4" />
                Avaliação Mínima
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                {[1, 2, 3, 4, 5].map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    onClick={() =>
                      setMinRating(rating === minRating ? 0 : rating)
                    }
                    className={`flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                      minRating >= rating
                        ? "bg-orange-500 text-white"
                        : "bg-blue-800/50 text-blue-300 hover:bg-blue-800"
                    }`}
                  >
                    <Star
                      className={`h-4 w-4 ${
                        minRating >= rating ? "fill-white" : "fill-none"
                      }`}
                    />
                    <span className="text-xs">{rating}+</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Filtros Adicionais */}
            <div>
              <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                <SlidersHorizontal className="h-4 w-4" />
                Outros Filtros
              </label>
              <div className="space-y-2">
                <label className="flex items-center gap-2 p-2 rounded hover:bg-blue-800/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                  />
                  <span className="text-sm">Apenas em estoque</span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded hover:bg-blue-800/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onSaleOnly}
                    onChange={(e) => setOnSaleOnly(e.target.checked)}
                    className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                  />
                  <span className="text-sm flex items-center gap-1">
                    <TrendingUp className="h-3 w-3" />
                    Apenas em promoção
                  </span>
                </label>
                <label className="flex items-center gap-2 p-2 rounded hover:bg-blue-800/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newProductsOnly}
                    onChange={(e) => setNewProductsOnly(e.target.checked)}
                    className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                  />
                  <span className="text-sm flex items-center gap-1">
                    <Sparkles className="h-3 w-3" />
                    Apenas produtos novos
                  </span>
                </label>
              </div>
            </div>

            {/* Resultados */}
            <div className="pt-4 border-t border-blue-800">
              <p className="text-sm text-blue-300">
                {filteredProducts.length} de {products.length} produtos
              </p>
            </div>
          </CardContent>
        </Card>
      </aside>

      {/* Overlay Mobile */}
      {isOpen && (
        <div
          className="lg:hidden fixed inset-0 bg-black/50 z-30"
          onClick={() => setIsOpen(false)}
        />
      )}
    </>
  );
}
