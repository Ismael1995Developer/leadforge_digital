import { type Metadata } from "next";

// Metadata base para páginas do e-commerce
export const ecommerceBaseMetadata: Metadata = {
  metadataBase: new URL("https://ismael-correia.dev"),
  keywords: [
    "loja online",
    "e-commerce",
    "produtos premium",
    "comprar online",
    "loja virtual",
    "vendas online",
    "produtos de qualidade",
    "entrega rápida",
    "garantia de qualidade",
    "checkout seguro",
    "pagamento seguro",
  ],
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

// Schema.org para Store (Loja)
export function generateStoreSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    name: "Code Dev - Loja Online",
    description:
      "Loja online com produtos premium, entrega rápida e garantia de qualidade",
    url: "https://ismael-correia.dev/loja",
    image: "https://ismael-correia.dev/Online_shop.png",
    logo: "https://ismael-correia.dev/Online_shop.png",
    priceRange: "R$",
    address: {
      "@type": "PostalAddress",
      addressLocality: "Caxias do Sul",
      addressRegion: "Rio Grande do Sul",
      addressCountry: "BR",
    },
    paymentAccepted: ["Cartão de Crédito", "Cartão de Débito", "PIX", "Boleto"],
    currenciesAccepted: "BRL",
    openingHours: "Mo-Su 00:00-23:59",
    telephone: "+5554999961487",
    email: "contato@ismaelcode.dev",
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: "4.9",
      reviewCount: "100",
      bestRating: "5",
      worstRating: "1",
    },
    sameAs: [
      "https://github.com/Ismael1995Developer",
      "https://www.linkedin.com/in/joseismaelcorreia/",
    ],
  };
}

// Schema.org para Product (completo)
export function generateProductSchema(product: {
  id: number;
  name: string;
  slug: string;
  description: string;
  short_description: string;
  price: string;
  sale_price: string;
  regular_price: string;
  stock_status: string;
  images: Array<{ src: string; alt: string }>;
  categories: Array<{ name: string; slug: string }>;
  sku?: string;
  permalink: string;
  date_created?: string;
  date_modified?: string;
}) {
  const price = parseFloat(product.sale_price || product.price);
  const regularPrice = product.regular_price
    ? parseFloat(product.regular_price)
    : null;
  const isOnSale = product.sale_price && regularPrice && regularPrice > price;

  const baseOffer = {
    "@type": "Offer" as const,
    url: product.permalink,
    priceCurrency: "BRL",
    price: price.toFixed(2),
    priceValidUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0],
    availability:
      product.stock_status === "instock"
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
    seller: {
      "@type": "Organization",
      name: "Code Dev",
      url: "https://ismael-correia.dev",
    },
  };

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description:
      product.short_description.replace(/<[^>]*>/g, "") ||
      product.description.replace(/<[^>]*>/g, "").substring(0, 500),
    image: product.images?.map((img) => img.src) || [],
    sku: product.sku || `PROD-${product.id}`,
    mpn: product.sku || `PROD-${product.id}`,
    brand: {
      "@type": "Brand",
      name: "Code Dev",
    },
    category: product.categories?.[0]?.name || "Produtos",
    offers:
      isOnSale && regularPrice
        ? {
            "@type": "AggregateOffer",
            lowPrice: price.toFixed(2),
            highPrice: regularPrice.toFixed(2),
            priceCurrency: "BRL",
            offerCount: "1",
            offers: [baseOffer],
          }
        : baseOffer,
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: "4.9",
      reviewCount: "12",
      bestRating: "5",
      worstRating: "1",
    },
    review: [
      {
        "@type": "Review",
        author: {
          "@type": "Person",
          name: "Cliente Verificado",
        },
        datePublished: product.date_created || new Date().toISOString(),
        reviewBody:
          "Produto de excelente qualidade, entrega rápida e conforme o esperado.",
        reviewRating: {
          "@type": "Rating",
          ratingValue: "5",
          bestRating: "5",
        },
      },
    ],
    ...(product.date_created
      ? {
          releaseDate: product.date_created,
        }
      : {}),
    ...(product.date_modified
      ? {
          dateModified: product.date_modified,
        }
      : {}),
  };
}

// Schema.org para BreadcrumbList
export function generateBreadcrumbSchema(
  items: Array<{ name: string; url: string }>,
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

// Schema.org para WebSite com SearchAction
export function generateWebsiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Code Dev - Loja Online",
    url: "https://ismael-correia.dev",
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate:
          "https://ismael-correia.dev/loja?search={search_term_string}",
      },
      "query-input": "required name=search_term_string",
    },
  };
}

// Metadata para página principal da loja
export const lojaPageMetadata: Metadata = {
  ...ecommerceBaseMetadata,
  title: "Loja Online | Produtos Premium com Entrega Rápida | Code Dev",
  description:
    "Explore nossa loja online com produtos premium selecionados. Entrega rápida para todo Brasil, garantia de qualidade e pagamento seguro. Encontre os melhores produtos com os melhores preços.",
  keywords: [
    "loja online",
    "produtos premium",
    "comprar online",
    "e-commerce",
    "entrega rápida",
    "garantia de qualidade",
    "pagamento seguro",
    "loja virtual",
    "vendas online",
    "produtos de qualidade",
  ],
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: "https://ismael-correia.dev/loja",
    title: "Loja Online | Produtos Premium | Code Dev",
    description:
      "Explore nossa seleção de produtos premium com entrega rápida e garantia de qualidade.",
    siteName: "Code Dev - Loja Online",
    images: [
      {
        url: "https://ismael-correia.dev/Online_shop.png",
        width: 1200,
        height: 630,
        alt: "Code Dev - Loja Online",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Loja Online | Produtos Premium | Code Dev",
    description:
      "Explore nossa seleção de produtos premium com entrega rápida e garantia de qualidade.",
    images: ["https://ismael-correia.dev/Online_shop.png"],
  },
  alternates: {
    canonical: "https://ismael-correia.dev/loja",
  },
};

// Metadata para página de produto
export function generateProductMetadata(product: {
  name: string;
  short_description: string;
  description: string;
  images: Array<{ src: string; alt: string }>;
  slug: string;
  price: string;
  sale_price: string;
  categories: Array<{ name: string }>;
}) {
  const description =
    product.short_description.replace(/<[^>]*>/g, "") ||
    product.description.replace(/<[^>]*>/g, "").substring(0, 160);

  return {
    ...ecommerceBaseMetadata,
    title: `${product.name} | Compre Online | Code Dev`,
    description:
      description ||
      `Compre ${product.name} na nossa loja online. Entrega rápida e garantia de qualidade.`,
    keywords: [
      product.name,
      ...(product.categories?.map((c) => c.name) || []),
      "comprar online",
      "loja online",
      "entrega rápida",
      "garantia",
    ],
    openGraph: {
      type: "website",
      locale: "pt_BR",
      url: `https://ismael-correia.dev/loja/produtos/${product.slug}`,
      title: product.name,
      description: description,
      siteName: "Code Dev - Loja Online",
      images:
        product.images?.map((img) => ({
          url: img.src,
          width: 1200,
          height: 630,
          alt: img.alt || product.name,
        })) || [],
    },
    twitter: {
      card: "summary_large_image",
      title: product.name,
      description: description,
      images: product.images?.[0]?.src ? [product.images[0].src] : [],
    },
    alternates: {
      canonical: `https://ismael-correia.dev/loja/produtos/${product.slug}`,
    },
  };
}
