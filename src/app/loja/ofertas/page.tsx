import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import {
  getWooCommerceProducts,
  getWooCommerceCategories,
} from "@/lib/woocommerce";
import { ProductsList } from "../components/ProductsList";
import { ProductsProvider } from "../components/ProductsContext";
import { LojaPageWrapper } from "../components/LojaPageWrapper";
import { SidebarFilters } from "../components/SidebarFilters";
import type { Metadata } from "next";
import { Flame, Percent, Clock, Zap } from "lucide-react";
import { ConfettiDecoration } from "../components/ConfettiDecoration";

export const metadata: Metadata = {
  title: "Ofertas Especiais | Loja",
  description: "Aproveite nossas ofertas especiais com descontos imperdíveis!",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function OfertasPage() {
  let products: Awaited<ReturnType<typeof getWooCommerceProducts>> = [];
  let categories: Awaited<ReturnType<typeof getWooCommerceCategories>> = [];

  try {
    [products, categories] = await Promise.all([
      getWooCommerceProducts(),
      getWooCommerceCategories(),
    ]);
  } catch (error) {
    console.error("Erro ao buscar produtos:", error);
  }

  // Filtrar apenas produtos em oferta
  const saleProducts = products.filter((p) => p.on_sale);

  // Calcular o maior desconto percentual entre os produtos em oferta
  let maxDiscount = 0;
  if (saleProducts.length > 0) {
    saleProducts.forEach((product) => {
      const price = parseFloat(product.sale_price || product.price || "0");
      const regularPrice = product.regular_price
        ? parseFloat(product.regular_price)
        : null;

      if (
        product.on_sale &&
        regularPrice !== null &&
        !isNaN(regularPrice) &&
        regularPrice > 0 &&
        !isNaN(price) &&
        price > 0 &&
        regularPrice > price
      ) {
        const discount = Math.round(
          ((regularPrice - price) / regularPrice) * 100,
        );
        if (discount > maxDiscount) {
          maxDiscount = discount;
        }
      }
    });
  }

  // Texto dinâmico baseado no maior desconto encontrado
  const discountText =
    maxDiscount > 0
      ? `Descontos de até ${maxDiscount}% OFF`
      : "Ofertas especiais imperdíveis";

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <ProductsProvider initialProducts={saleProducts}>
        <LojaPageWrapper>
          {/* Sidebar de Filtros */}
          <SidebarFilters products={saleProducts} categories={categories} />

          {/* Container de Conteúdo */}
          <div className="flex-1 min-w-0">
            {/* Banner/Treteiro de Ofertas */}
            <div className="relative w-full overflow-hidden bg-gradient-to-br from-red-600 via-orange-600 to-yellow-500 py-12 md:py-16">
              {/* Efeitos de fundo */}
              <div className="absolute inset-0 opacity-20">
                <div className="absolute top-0 left-0 w-96 h-96 bg-yellow-300 rounded-full blur-3xl"></div>
                <div className="absolute bottom-0 right-0 w-96 h-96 bg-red-400 rounded-full blur-3xl"></div>
              </div>

              {/* Conteúdo do Banner */}
              <Container size="2xl">
                <div className="relative z-10 text-center">
                  <div className="flex items-center justify-center gap-3 mb-4">
                    <Flame className="h-8 w-8 md:h-12 md:w-12 text-yellow-300 animate-pulse" />
                    <h1 className="text-4xl md:text-6xl font-black text-white drop-shadow-2xl">
                      OFERTAS ESPECIAIS
                    </h1>
                    <Flame className="h-8 w-8 md:h-12 md:w-12 text-yellow-300 animate-pulse" />
                  </div>

                  <div className="flex items-center justify-center gap-2 mb-6">
                    {maxDiscount > 0 && (
                      <Percent className="h-6 w-6 md:h-8 md:w-8 text-yellow-300" />
                    )}
                    <p className="text-xl md:text-3xl font-bold text-white drop-shadow-lg">
                      {discountText}
                    </p>
                    {maxDiscount > 0 && (
                      <Percent className="h-6 w-6 md:h-8 md:w-8 text-yellow-300" />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-4 md:gap-6 text-white/90">
                    <div className="flex items-center gap-2">
                      <Zap className="h-5 w-5 text-yellow-300" />
                      <span className="text-sm md:text-base font-semibold">
                        Ofertas por tempo limitado
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="h-5 w-5 text-yellow-300" />
                      <span className="text-sm md:text-base font-semibold">
                        {saleProducts.length} produtos em promoção
                      </span>
                    </div>
                  </div>

                  {/* Badge de contagem */}
                  <div className="mt-8 inline-block">
                    <div className="bg-white/20 backdrop-blur-md px-6 py-3 rounded-full border-2 border-white/30">
                      <span className="text-2xl md:text-4xl font-black text-white">
                        {saleProducts.length} PRODUTOS
                      </span>
                      <span className="text-lg md:text-2xl font-bold text-yellow-300 ml-2">
                        EM OFERTA
                      </span>
                    </div>
                  </div>
                </div>
              </Container>

              {/* Decoração - Confetes animados */}
              <ConfettiDecoration />
            </div>

            {/* Lista de Produtos em Oferta */}
            <Section className="!bg-transparent py-8">
              <Container size="2xl">
                {saleProducts.length > 0 ? (
                  <ProductsList products={saleProducts} />
                ) : (
                  <div className="text-center py-16">
                    <p className="text-xl text-zinc-600">
                      Nenhum produto em oferta no momento.
                    </p>
                  </div>
                )}
              </Container>
            </Section>
          </div>
        </LojaPageWrapper>
      </ProductsProvider>
    </div>
  );
}
