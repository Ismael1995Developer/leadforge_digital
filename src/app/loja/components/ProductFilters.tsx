"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useProducts } from "./ProductsContext";
import {
  Filter,
  X,
  Search,
  Star,
  DollarSign,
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
  // Log para verificar se o componente está sendo renderizado
  useEffect(() => {
    console.log("[ProductFilters] Componente renderizado");
  }, []);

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
  const asideRef = useRef<HTMLElement>(null);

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

  interface Brand {
    id: number;
    name: string;
    slug: string;
    count: number;
  }

  const [selectedBrands, setSelectedBrands] = useState<number[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [isLoadingBrands, setIsLoadingBrands] = useState(true);
  const [priceRange, setPriceRange] = useState<[number, number]>([0, 10000]);
  const [minRating, setMinRating] = useState(0);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [onSaleOnly, setOnSaleOnly] = useState(false);
  const [newProductsOnly, setNewProductsOnly] = useState(false);

  // Buscar marcas da API do WordPress
  useEffect(() => {
    const fetchBrands = async () => {
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "ProductFilters.tsx:87",
            message: "Fetch brands started",
            data: {},
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "C",
          }),
        },
      ).catch(() => {});
      // #endregion
      try {
        setIsLoadingBrands(true);
        console.log("[ProductFilters] Buscando marcas...");

        const response = await fetch("/api/woocommerce/brands", {
          cache: "no-store",
        });
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "ProductFilters.tsx:94",
              message: "Fetch response received",
              data: {
                status: response.status,
                ok: response.ok,
                statusText: response.statusText,
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "C",
            }),
          },
        ).catch(() => {});
        // #endregion

        console.log(
          "[ProductFilters] Resposta da API:",
          response.status,
          response.statusText,
        );

        if (!response.ok) {
          console.error(
            "[ProductFilters] Erro na resposta:",
            response.status,
            response.statusText,
          );
          const errorText = await response
            .text()
            .catch(() => "Erro desconhecido");
          console.error("[ProductFilters] Detalhes do erro:", errorText);
          setBrands([]);
          return;
        }

        const data = await response.json();
        console.log("[ProductFilters] Dados recebidos:", data);
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "ProductFilters.tsx:116",
              message: "Data parsed",
              data: {
                hasBrands: !!data.brands,
                isArray: Array.isArray(data.brands),
                brandsCount: Array.isArray(data.brands)
                  ? data.brands.length
                  : 0,
                success: data.success,
                dataKeys: Object.keys(data),
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "C",
            }),
          },
        ).catch(() => {});
        // #endregion

        // Tratar tanto sucesso quanto erro, mas sempre tentar usar os dados se existirem
        if (data.brands && Array.isArray(data.brands)) {
          console.log(
            "[ProductFilters] Marcas encontradas:",
            data.brands.length,
            data.brands,
          );
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "ProductFilters.tsx:120",
                message: "Setting brands state",
                data: {
                  count: data.brands.length,
                  brands: data.brands.slice(0, 5),
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "C",
              }),
            },
          ).catch(() => {});
          // #endregion
          setBrands(data.brands);
        } else if (response.ok && data.success) {
          // Se a resposta foi ok mas não tem brands, pode ser array vazio
          console.log(
            "[ProductFilters] Nenhuma marca retornada, mas resposta OK",
          );
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "ProductFilters.tsx:128",
                message: "No brands but OK response",
                data: {},
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "C",
              }),
            },
          ).catch(() => {});
          // #endregion
          setBrands([]);
        } else {
          console.warn(
            "[ProductFilters] Formato de resposta inesperado:",
            data,
          );
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "ProductFilters.tsx:134",
                message: "Unexpected format",
                data: { data },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "C",
              }),
            },
          ).catch(() => {});
          // #endregion
          setBrands([]);
        }
      } catch (error) {
        console.error("[ProductFilters] Erro ao buscar marcas:", error);
        if (error instanceof Error) {
          console.error("[ProductFilters] Mensagem de erro:", error.message);
          console.error("[ProductFilters] Stack:", error.stack);
        }
        setBrands([]);
      } finally {
        setIsLoadingBrands(false);
        console.log(
          "[ProductFilters] Busca de marcas finalizada, isLoadingBrands:",
          false,
        );
      }
    };

    fetchBrands();
  }, []);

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

      // Filtro de marca - atualizado para usar IDs
      if (selectedBrands.length > 0) {
        let hasBrand = false;
        const selectedBrandNames = brands
          .filter((b) => selectedBrands.includes(b.id))
          .map((b) => b.name.toLowerCase());

        const brandAttr = product.attributes?.find(
          (attr) =>
            attr.name.toLowerCase() === "marca" ||
            attr.name.toLowerCase() === "brand" ||
            attr.name.toLowerCase() === "fabricante" ||
            attr.name.toLowerCase() === "manufacturer",
        );
        if (brandAttr?.options) {
          hasBrand = brandAttr.options.some((opt) =>
            selectedBrandNames.includes(opt.toLowerCase()),
          );
        }
        if (!hasBrand) {
          // Verificar em tags como fallback
          const brandTag = product.tags?.find((tag) =>
            selectedBrandNames.some((brandName) =>
              tag.name.toLowerCase().includes(brandName),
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
    brands,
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

  // Instrumentação para debug removida para evitar erros de conexão
  // Os logs de debug foram removidos pois causavam erros de conexão
  // Se necessário para debug, usar console.log diretamente apenas em desenvolvimento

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
          className="w-full flex items-center justify-center gap-2 border-orange-500 text-orange-500 hover:bg-orange-50 bg-white"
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
          fixed lg:sticky lg:top-28 left-0 z-40
          h-[calc(100vh-3.5rem)] lg:h-[calc(100vh-9rem)]
          w-80 max-w-[90vw] lg:w-full
          bg-gradient-to-b from-zinc-900 via-zinc-800 to-zinc-900 text-white
          transform transition-transform duration-300 ease-in-out
          overflow-hidden
          ${isOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
          shadow-xl lg:shadow-none
        `}
        ref={asideRef}
      >
        <Card className="h-full bg-transparent border-0 rounded-none flex flex-col">
          <CardHeader className="sticky top-0 bg-gradient-to-r from-zinc-900 to-zinc-800 z-10 border-b border-zinc-700/50 p-5 flex-shrink-0 backdrop-blur-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold flex items-center gap-2 text-white">
                <Filter className="h-5 w-5 text-orange-400" />
                Filtros
              </h3>
              <div className="flex items-center gap-2">
                {hasActiveFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={clearFilters}
                    className="text-white hover:bg-zinc-700/50 text-xs border border-zinc-600/50"
                  >
                    Limpar
                  </Button>
                )}
                <button
                  onClick={() => setIsOpen(false)}
                  className="lg:hidden p-1 rounded hover:bg-zinc-700/50 transition-colors"
                  aria-label="Fechar filtros"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-5 space-y-6 flex-1 overflow-y-auto">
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
                className="w-full px-4 py-2.5 rounded-lg bg-zinc-800/60 border border-zinc-700/50 text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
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
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/60 border border-zinc-700/50 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
                    placeholder="Mín"
                  />
                  <span className="text-zinc-400">-</span>
                  <input
                    type="number"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[1]}
                    onChange={(e) =>
                      setPriceRange([priceRange[0], Number(e.target.value)])
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/60 border border-zinc-700/50 text-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50 focus:border-orange-500/50 transition-all"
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
                    className="w-full h-2 bg-zinc-700/50 rounded-lg appearance-none cursor-pointer accent-orange-500"
                  />
                  <input
                    type="range"
                    min={priceRangeData.min}
                    max={priceRangeData.max}
                    value={priceRange[1]}
                    onChange={(e) =>
                      setPriceRange([priceRange[0], Number(e.target.value)])
                    }
                    className="w-full h-2 bg-zinc-700/50 rounded-lg appearance-none cursor-pointer accent-orange-500"
                  />
                </div>
                <div className="flex justify-between text-xs text-zinc-400">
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

            {/* Filtro de Marcas - Substituído de Categorias */}
            {/* #region agent log */}
            {(() => {
              fetch(
                "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    location: "ProductFilters.tsx:503",
                    message: "Render brands section",
                    data: {
                      isLoadingBrands,
                      brandsCount: brands.length,
                      brands: brands.slice(0, 3),
                    },
                    timestamp: Date.now(),
                    sessionId: "debug-session",
                    runId: "run1",
                    hypothesisId: "D",
                  }),
                },
              ).catch(() => {});
              return null;
            })()}
            {/* #endregion */}
            {isLoadingBrands ? (
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                  <Package className="h-4 w-4" />
                  Marcas
                </label>
                <div className="text-sm text-zinc-400">
                  Carregando marcas...
                </div>
              </div>
            ) : brands.length > 0 ? (
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                  <Package className="h-4 w-4" />
                  Marcas
                </label>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {brands.map((brand) => (
                    <label
                      key={brand.id}
                      className="flex items-center gap-2 p-2 rounded-lg hover:bg-zinc-700/50 cursor-pointer transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={selectedBrands.includes(brand.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedBrands([...selectedBrands, brand.id]);
                          } else {
                            setSelectedBrands(
                              selectedBrands.filter((id) => id !== brand.id),
                            );
                          }
                        }}
                        className="w-4 h-4 rounded border-blue-700 text-orange-500 focus:ring-orange-500 focus:ring-2"
                      />
                      <span className="text-sm flex-1">
                        {brand.name || "Marca sem nome"}
                      </span>
                      <span className="text-xs text-zinc-400">
                        ({brand.count ?? 0})
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold mb-2">
                  <Package className="h-4 w-4" />
                  Marcas
                </label>
                <div className="text-sm text-zinc-400">
                  Nenhuma marca disponível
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
