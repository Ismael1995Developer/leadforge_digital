/**
 * Cliente WooCommerce REST API
 * Integração com WordPress/WooCommerce para buscar produtos
 */

interface WooCommerceProduct {
  id: number;
  name: string;
  slug: string;
  permalink: string;
  description: string;
  short_description: string;
  price: string;
  regular_price: string;
  sale_price: string;
  on_sale: boolean;
  date_created?: string;
  date_modified?: string;
  sku?: string;
  images: Array<{
    id: number;
    src: string;
    alt: string;
    name: string;
  }>;
  stock_status: "instock" | "outofstock" | "onbackorder";
  stock_quantity: number | null;
  categories: Array<{
    id: number;
    name: string;
    slug: string;
  }>;
  tags: Array<{
    id: number;
    name: string;
    slug: string;
  }>;
  attributes: Array<{
    id: number;
    name: string;
    options: string[];
  }>;
  meta_data: Array<{
    id: number;
    key: string;
    value: string | number | boolean;
  }>;
}

interface WooCommerceVariation {
  id: number;
  sku: string;
  price: string;
  regular_price: string;
  sale_price: string;
  on_sale: boolean;
  stock_status: "instock" | "outofstock" | "onbackorder";
  stock_quantity: number | null;
  attributes: Array<{
    id: number;
    name: string;
    option: string;
  }>;
  image?: {
    id: number;
    src: string;
    alt: string;
  };
}

export interface WooCommerceApiConfig {
  url: string;
  consumerKey: string;
  consumerSecret: string;
}

/**
 * Obter configuração da API WooCommerce das variáveis de ambiente
 */
export function getWooCommerceConfig(): WooCommerceApiConfig {
  const url = process.env.WC_API_URL;
  const consumerKey = process.env.WC_CONSUMER_KEY;
  const consumerSecret = process.env.WC_CONSUMER_SECRET;

  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "woocommerce.ts:80",
      message: "getWooCommerceConfig entry",
      data: {
        hasUrl: !!url,
        hasKey: !!consumerKey,
        hasSecret: !!consumerSecret,
        urlLength: url?.length || 0,
        keyLength: consumerKey?.length || 0,
        secretLength: consumerSecret?.length || 0,
      },
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "A",
    }),
  }).catch(() => {});
  // #endregion

  if (!url || !consumerKey || !consumerSecret) {
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "woocommerce.ts:86",
        message: "Config validation failed",
        data: {
          missingUrl: !url,
          missingKey: !consumerKey,
          missingSecret: !consumerSecret,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "A",
      }),
    }).catch(() => {});
    // #endregion
    throw new Error(
      "WooCommerce API não configurada. Configure WC_API_URL, WC_CONSUMER_KEY e WC_CONSUMER_SECRET nas variáveis de ambiente.",
    );
  }

  // Validar e normalizar URL
  let normalizedUrl = url.trim().replace(/\/$/, ""); // Remove trailing slash

  // Remover protocolo se existir para normalizar
  normalizedUrl = normalizedUrl.replace(/^https?:\/\//, "");

  // Remover qualquer .com duplicado no final (ex: word.ismaelcode.dev.br.com -> word.ismaelcode.dev.br)
  normalizedUrl = normalizedUrl.replace(/\.com$/, "");

  // Garantir que a URL tenha protocolo HTTPS
  normalizedUrl = `https://${normalizedUrl}`;

  // Validar formato da URL
  try {
    const urlObj = new URL(normalizedUrl);
    // Validar que o hostname não está vazio
    if (!urlObj.hostname || urlObj.hostname.length === 0) {
      throw new Error("Hostname vazio");
    }
  } catch {
    throw new Error(
      `URL do WooCommerce inválida: ${url}. Use um formato válido como: https://word.ismaelcode.dev.br ou word.ismaelcode.dev.br`,
    );
  }

  // Log da URL normalizada (apenas em desenvolvimento)
  if (process.env.NODE_ENV === "development") {
    console.log("🔧 URL WooCommerce normalizada:", normalizedUrl);
  }

  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "woocommerce.ts:125",
      message: "getWooCommerceConfig success",
      data: { normalizedUrl, urlLength: normalizedUrl.length },
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "C",
    }),
  }).catch(() => {});
  // #endregion

  return {
    url: normalizedUrl,
    consumerKey,
    consumerSecret,
  };
}

/**
 * Criar URL autenticada para API WooCommerce
 */
export function createAuthenticatedUrl(
  config: WooCommerceApiConfig,
  endpoint: string,
  params?: Record<string, string | number>,
): string {
  try {
    const baseUrl = `${config.url}/wp-json/wc/v3/${endpoint}`;
    const url = new URL(baseUrl);

    // Adicionar credenciais como query params (Basic Auth)
    url.searchParams.append("consumer_key", config.consumerKey);
    url.searchParams.append("consumer_secret", config.consumerSecret);

    // Adicionar outros parâmetros
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, String(value));
      });
    }

    return url.toString();
  } catch (error) {
    console.error("Erro ao criar URL autenticada:", error);
    throw new Error(
      `Erro ao criar URL da API: ${error instanceof Error ? error.message : "Erro desconhecido"}`,
    );
  }
}

/**
 * Buscar produtos do WooCommerce
 */
export async function getWooCommerceProducts(options?: {
  perPage?: number;
  page?: number;
  category?: number;
  search?: string;
  orderby?: "date" | "price" | "popularity" | "rating" | "title";
  order?: "asc" | "desc";
  status?: "any" | "draft" | "pending" | "private" | "publish";
}): Promise<WooCommerceProduct[]> {
  try {
    const config = getWooCommerceConfig();

    const params: Record<string, string | number> = {
      per_page: options?.perPage || 12,
      page: options?.page || 1,
      status: options?.status || "publish",
    };

    if (options?.category) {
      params.category = options.category;
    }

    if (options?.search) {
      params.search = options.search;
    }

    if (options?.orderby) {
      params.orderby = options.orderby;
      params.order = options.order || "desc";
    }

    const url = createAuthenticatedUrl(config, "products", params);

    // Log da URL (sem credenciais) para debug
    const urlForLog = url
      .replace(/consumer_key=[^&]*/, "consumer_key=***")
      .replace(/consumer_secret=[^&]*/, "consumer_secret=***");
    console.log("🔍 Buscando produtos WooCommerce:", urlForLog);

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "woocommerce.ts:200",
        message: "Before fetch",
        data: { urlForLog, urlLength: url.length },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "C",
      }),
    }).catch(() => {});
    // #endregion

    // Criar AbortController para timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 segundos de timeout

    try {
      console.error("[WOOCOMMERCE DEBUG] Fetching products from:", urlForLog);

      const response = await fetch(url, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        // Cache por 5 minutos em produção
        next: { revalidate: 300 },
      });

      console.error("[WOOCOMMERCE DEBUG] Response received:", {
        status: response.status,
        statusText: response.statusText,
        ok: response.ok,
      });

      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "woocommerce.ts:217",
            message: "Fetch response received",
            data: {
              status: response.status,
              statusText: response.statusText,
              ok: response.ok,
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "D",
          }),
        },
      ).catch(() => {});
      // #endregion

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        console.error("❌ Erro ao buscar produtos WooCommerce:", {
          status: response.status,
          statusText: response.statusText,
          url: urlForLog,
          error: errorText.substring(0, 500), // Limitar tamanho do log
        });

        // Se for erro 401, pode ser problema de autenticação
        if (response.status === 401) {
          throw new Error(
            "Erro de autenticação. Verifique WC_CONSUMER_KEY e WC_CONSUMER_SECRET.",
          );
        }

        // Se for erro 404, pode ser que a API não esteja ativa
        if (response.status === 404) {
          throw new Error(
            "API WooCommerce não encontrada. Verifique se o WooCommerce REST API está ativo no WordPress.",
          );
        }

        throw new Error(
          `Erro ao buscar produtos: ${response.status} ${response.statusText}`,
        );
      }

      const products: WooCommerceProduct[] = await response.json();
      console.error(
        `[WOOCOMMERCE DEBUG] ✅ ${products.length} produtos encontrados`,
      );
      console.error("[WOOCOMMERCE DEBUG] Products details:", {
        count: products.length,
        firstProductId: products[0]?.id,
        firstProductName: products[0]?.name,
        isArray: Array.isArray(products),
      });

      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "woocommerce.ts:249",
            message: "Products fetched successfully",
            data: { productsCount: products.length },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "D",
          }),
        },
      ).catch(() => {});
      // #endregion

      return products;
    } catch (fetchError: unknown) {
      clearTimeout(timeoutId);

      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "woocommerce.ts:250",
            message: "Fetch error caught",
            data: {
              errorName:
                fetchError instanceof Error ? fetchError.name : "unknown",
              errorMessage:
                fetchError instanceof Error ? fetchError.message : "unknown",
              isAbortError:
                fetchError instanceof Error && fetchError.name === "AbortError",
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "E",
          }),
        },
      ).catch(() => {});
      // #endregion

      if (fetchError instanceof Error) {
        // Verificar se foi timeout
        if (fetchError.name === "AbortError") {
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "woocommerce.ts:256",
                message: "Timeout error",
                data: {},
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "E",
              }),
            },
          ).catch(() => {});
          // #endregion
          throw new Error(
            "Timeout ao conectar com WooCommerce. Verifique se o servidor está acessível.",
          );
        }

        // Verificar se foi erro de rede
        if (
          fetchError.message.includes("fetch failed") ||
          fetchError.message.includes("ECONNREFUSED") ||
          fetchError.message.includes("ENOTFOUND")
        ) {
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "woocommerce.ts:267",
                message: "Network error",
                data: {
                  errorMessage: fetchError.message,
                  configUrl: config.url,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "E",
              }),
            },
          ).catch(() => {});
          // #endregion
          throw new Error(
            `Não foi possível conectar ao servidor WooCommerce. Verifique se a URL ${config.url} está correta e acessível.`,
          );
        }

        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "woocommerce.ts:272",
              message: "Other error thrown",
              data: { errorMessage: fetchError.message },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "E",
            }),
          },
        ).catch(() => {});
        // #endregion
        throw fetchError;
      }

      throw new Error("Erro desconhecido ao buscar produtos");
    }
  } catch (error) {
    console.error(
      "[WOOCOMMERCE DEBUG] ❌ ERROR in getWooCommerceProducts:",
      error,
    );
    console.error("[WOOCOMMERCE DEBUG] Error details:", {
      message: error instanceof Error ? error.message : "unknown",
      name: error instanceof Error ? error.name : "unknown",
      stack:
        error instanceof Error ? error.stack?.substring(0, 1000) : "no stack",
      isConfigError:
        error instanceof Error && error.message.includes("não configurada"),
      willReturnEmpty: !(
        error instanceof Error && error.message.includes("não configurada")
      ),
    });

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "woocommerce.ts:277",
        message: "Outer catch block",
        data: {
          errorMessage: error instanceof Error ? error.message : "unknown",
          errorName: error instanceof Error ? error.name : "unknown",
          errorStack:
            error instanceof Error
              ? error.stack?.substring(0, 1000)
              : "no stack",
          isConfigError:
            error instanceof Error && error.message.includes("não configurada"),
          willReturnEmpty: !(
            error instanceof Error && error.message.includes("não configurada")
          ),
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion

    // Se for erro de configuração, não retornar array vazio (para mostrar erro)
    if (error instanceof Error && error.message.includes("não configurada")) {
      throw error;
    }

    console.error(
      "[WOOCOMMERCE DEBUG] ⚠️ Returning EMPTY array due to error (non-config error)",
    );

    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "woocommerce.ts:506",
        message: "Returning empty array due to error",
        data: {
          errorMessage: error instanceof Error ? error.message : "unknown",
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "B",
      }),
    }).catch(() => {});
    // #endregion

    // Retornar array vazio em caso de erro para não quebrar a página
    return [];
  }
}

/**
 * Buscar um produto específico por slug
 */
export async function getWooCommerceProductBySlug(
  slug: string,
): Promise<WooCommerceProduct | null> {
  try {
    const config = getWooCommerceConfig();

    const url = createAuthenticatedUrl(config, "products", {
      slug,
      status: "publish",
    });

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 300 },
    });

    if (!response.ok) {
      return null;
    }

    const products: WooCommerceProduct[] = await response.json();
    return products.length > 0 ? products[0] : null;
  } catch (error) {
    console.error("Erro ao buscar produto WooCommerce:", error);
    return null;
  }
}

/**
 * Buscar categorias do WooCommerce
 */
export async function getWooCommerceCategories(): Promise<
  Array<{
    id: number;
    name: string;
    slug: string;
    count: number;
  }>
> {
  try {
    const config = getWooCommerceConfig();

    const url = createAuthenticatedUrl(config, "products/categories", {
      per_page: 100,
      hide_empty: "1",
    });

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 600 }, // Cache por 10 minutos
    });

    if (!response.ok) {
      return [];
    }

    const categories = await response.json();
    interface WooCommerceCategory {
      id: number;
      name: string;
      slug: string;
      count?: number;
    }
    return (categories as WooCommerceCategory[]).map((cat) => ({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      count: cat.count ?? 0,
    }));
  } catch (error) {
    console.error("Erro ao buscar categorias WooCommerce:", error);
    return [];
  }
}

/**
 * Tipo de resultado da API com status
 */
export interface WooCommerceApiResult<T> {
  data: T;
  status: "success" | "empty" | "error" | "maintenance";
  message?: string;
}

/**
 * Buscar variações de um produto do WooCommerce
 */
export async function getWooCommerceProductVariations(
  productId: number,
): Promise<WooCommerceVariation[]> {
  try {
    const config = getWooCommerceConfig();

    const url = createAuthenticatedUrl(
      config,
      `products/${productId}/variations`,
      {
        per_page: 100,
      },
    );

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 300 },
    });

    if (!response.ok) {
      return [];
    }

    const variations: WooCommerceVariation[] = await response.json();
    return variations;
  } catch (error) {
    console.error("Erro ao buscar variações do produto:", error);
    return [];
  }
}

/**
 * Interface para pedido do WooCommerce
 */
interface WooCommerceOrder {
  id: number;
  status: string;
  date_created: string;
  total: string;
  currency: string;
  billing: {
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    address_1: string;
    city: string;
    state: string;
    postcode: string;
    country: string;
  };
  shipping: {
    first_name: string;
    last_name: string;
    address_1: string;
    city: string;
    state: string;
    postcode: string;
    country: string;
  };
  line_items: Array<{
    id: number;
    name: string;
    quantity: number;
    price: string;
  }>;
  meta_data: Array<{
    key: string;
    value: string;
  }>;
}

/**
 * Buscar pedido por ID ou número de rastreamento
 */
export async function getWooCommerceOrder(
  orderIdOrTracking: string | number,
): Promise<WooCommerceOrder | null> {
  try {
    const config = getWooCommerceConfig();
    const url = createAuthenticatedUrl(config, `orders/${orderIdOrTracking}`);

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 60 }, // Cache por 1 minuto
    });

    if (!response.ok) {
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error("Erro ao buscar pedido WooCommerce:", error);
    return null;
  }
}

/**
 * Buscar pedidos de um cliente por email
 */
export async function getWooCommerceCustomerOrders(
  email: string,
): Promise<WooCommerceOrder[]> {
  try {
    const config = getWooCommerceConfig();
    const url = createAuthenticatedUrl(config, "orders", {
      customer: email,
      per_page: 50,
      orderby: "date",
      order: "desc",
    });

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 60 },
    });

    if (!response.ok) {
      return [];
    }

    return await response.json();
  } catch (error) {
    console.error("Erro ao buscar pedidos do cliente:", error);
    return [];
  }
}

export type { WooCommerceProduct, WooCommerceVariation, WooCommerceOrder };

// Funções já exportadas diretamente acima, não é necessário re-exportar

/**
 * Interface para criação de cliente no WooCommerce
 */
export interface WooCommerceCustomer {
  email: string;
  first_name: string;
  last_name: string;
  username?: string;
  password?: string;
  billing?: {
    first_name: string;
    last_name: string;
    email: string;
    phone?: string;
    address_1?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
}

/**
 * Criar cliente no WooCommerce
 */
export async function createWooCommerceCustomer(
  customer: WooCommerceCustomer,
): Promise<{ id: number; email: string } | null> {
  try {
    const config = getWooCommerceConfig();
    const url = createAuthenticatedUrl(config, "customers");

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: customer.email,
        first_name: customer.first_name,
        last_name: customer.last_name,
        username: customer.username || customer.email,
        password: customer.password,
        billing: customer.billing || {
          first_name: customer.first_name,
          last_name: customer.last_name,
          email: customer.email,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Erro ao criar cliente:", errorText);
      return null;
    }

    const newCustomer = await response.json();
    return {
      id: newCustomer.id,
      email: newCustomer.email,
    };
  } catch (error) {
    console.error("Erro ao criar cliente WooCommerce:", error);
    return null;
  }
}
