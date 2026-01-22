/**
 * Cliente WordPress REST API
 * Integração com WordPress para buscar posts e conteúdo
 */

import { getWooCommerceConfig } from "./woocommerce";

export interface WordPressPost {
  id: number;
  title: {
    rendered: string;
  };
  excerpt: {
    rendered: string;
  };
  content: {
    rendered: string;
  };
  link: string;
  date: string;
  modified: string;
  slug: string;
  featured_media: number;
  _embedded?: {
    "wp:featuredmedia"?: Array<{
      source_url: string;
      alt_text: string;
      media_details?: {
        width: number;
        height: number;
      };
    }>;
  };
  categories?: number[];
  tags?: number[];
}

export interface WordPressPostImage {
  src: string;
  alt: string;
  width?: number;
  height?: number;
}

/**
 * Buscar posts do WordPress via REST API
 */
export async function getWordPressPosts(
  options: {
    perPage?: number;
    category?: number;
    search?: string;
    orderby?: "date" | "title" | "modified";
    order?: "asc" | "desc";
  } = {},
): Promise<WordPressPost[]> {
  try {
    const config = getWooCommerceConfig();
    const {
      perPage = 10,
      category,
      search,
      orderby = "date",
      order = "desc",
    } = options;

    // Construir URL da API WordPress
    const baseUrl = `${config.url}/wp-json/wp/v2/posts`;
    const url = new URL(baseUrl);

    // Adicionar parâmetros
    url.searchParams.append("per_page", String(perPage));
    url.searchParams.append("status", "publish");
    url.searchParams.append("_embed", "1"); // Incluir imagens destacadas
    url.searchParams.append("orderby", orderby);
    url.searchParams.append("order", order);

    if (category) {
      url.searchParams.append("categories", String(category));
    }

    if (search) {
      url.searchParams.append("search", search);
    }

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 60 }, // Cache de 1 minuto
    });

    if (!response.ok) {
      console.error(
        "Erro ao buscar posts WordPress:",
        response.status,
        response.statusText,
      );
      return [];
    }

    const posts: WordPressPost[] = await response.json();
    return posts;
  } catch (error) {
    console.error("Erro ao buscar posts WordPress:", error);
    return [];
  }
}

/**
 * Extrair imagem destacada de um post
 */
export function getPostFeaturedImage(
  post: WordPressPost,
): WordPressPostImage | null {
  if (!post._embedded?.["wp:featuredmedia"]?.[0]) {
    return null;
  }

  const media = post._embedded["wp:featuredmedia"][0];
  return {
    src: media.source_url,
    alt: media.alt_text || post.title.rendered,
    width: media.media_details?.width,
    height: media.media_details?.height,
  };
}

/**
 * Limpar HTML do excerpt
 */
export function cleanExcerpt(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z]+;/gi, "")
    .trim()
    .substring(0, 150);
}
