/**
 * Produtos comerciais (PR 5A.11) — a vitrine dos recursos que a LeadForge
 * vende sob a própria marca (CRM, IA, redes sociais…), configurada em CÓDIGO.
 * Não é CMS: adicionar um produto é adicionar um objeto aqui + cadastrar o
 * pacote (`SitePackage`) pela tela comercial.
 *
 * Regras:
 *  - **preço, período, trial, CTA e checkout vêm SEMPRE do `SitePackage`**
 *    (e do fluxo self-service do 4E): este arquivo só aponta para os pacotes
 *    pelo `slug` (`planSlugs`) e nunca repete valor comercial;
 *  - **o provedor nunca aparece**: o cliente compra "LeadForge CRM", não o
 *    fornecedor. `validateProdutos` recusa qualquer texto com o nome de um
 *    provider conhecido — a trava é o teste `produtos.test.ts`, que usa o
 *    registry do Provider Framework;
 *  - a página é `/produtos/<slug>`; a seção da home só mostra produtos com
 *    `home` definido, na ordem de `home.order`.
 */

import type { PublicSitePackageDTO } from "@backend/lib/sitePackages/types";

export interface ProdutoBeneficio {
  title: string;
  text: string;
}

export interface ProdutoFaq {
  question: string;
  answer: string;
}

export interface ProdutoConfig {
  /** Letras minúsculas, números e hífens; vira `/produtos/<slug>`. */
  slug: string;
  /** Nome comercial, na marca LeadForge. */
  name: string;
  /** Uma linha: o que o produto resolve. */
  tagline: string;
  /** Data da última mudança de CONTEÚDO (sitemap `lastmod`), AAAA-MM-DD. */
  updatedAt: string;
  seo: { title: string; description: string; keywords?: string[] };
  hero: { badge?: string; headline: string; subheadline: string };
  benefits: ProdutoBeneficio[];
  faq: ProdutoFaq[];
  /** `SitePackage.slug` dos planos, na ordem de exibição. */
  planSlugs: string[];
  /** Presente = aparece na seção de produtos da home. */
  home?: { order: number; summary: string; featured?: boolean };
}

/**
 * Catálogo de produtos. Vazio até o dono definir o primeiro (texto, SEO e
 * planos são decisão comercial, não de código) — com a lista vazia a rota
 * responde 404 e a seção da home não renderiza.
 */
export const PRODUTOS: readonly ProdutoConfig[] = [];

export const PRODUTO_PATH_PREFIX = "/produtos";

export function produtoPath(slug: string): string {
  return `${PRODUTO_PATH_PREFIX}/${slug}`;
}

export function getProduto(
  slug: string,
  list: readonly ProdutoConfig[] = PRODUTOS,
): ProdutoConfig | null {
  return list.find((p) => p.slug === slug) ?? null;
}

export function produtosDaHome(
  list: readonly ProdutoConfig[] = PRODUTOS,
): ProdutoConfig[] {
  return list
    .filter((p) => p.home !== undefined)
    .sort((a, b) => (a.home?.order ?? 0) - (b.home?.order ?? 0));
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Todo texto visível ao cliente do produto (para a checagem anti-vazamento). */
export function produtoTexts(p: ProdutoConfig): string[] {
  return [
    p.name,
    p.tagline,
    p.seo.title,
    p.seo.description,
    ...(p.seo.keywords ?? []),
    p.hero.badge ?? "",
    p.hero.headline,
    p.hero.subheadline,
    ...p.benefits.flatMap((b) => [b.title, b.text]),
    ...p.faq.flatMap((f) => [f.question, f.answer]),
    p.home?.summary ?? "",
  ];
}

/**
 * Problemas de consistência do catálogo (vazio = válido). `forbiddenTerms`
 * são nomes de fornecedores que NUNCA podem aparecer para o cliente.
 */
export function validateProdutos(
  list: readonly ProdutoConfig[],
  forbiddenTerms: readonly string[] = [],
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const terms = forbiddenTerms
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);
  for (const p of list) {
    if (!SLUG.test(p.slug)) problems.push(`${p.slug}: slug inválido.`);
    if (seen.has(p.slug)) problems.push(`${p.slug}: slug duplicado.`);
    seen.add(p.slug);
    if (!DATE.test(p.updatedAt))
      problems.push(`${p.slug}: updatedAt inválido.`);
    if (p.planSlugs.length === 0) problems.push(`${p.slug}: sem planos.`);
    if (new Set(p.planSlugs).size !== p.planSlugs.length) {
      problems.push(`${p.slug}: plano repetido.`);
    }
    for (const text of produtoTexts(p)) {
      const lower = text.toLowerCase();
      const hit = terms.find((t) => lower.includes(t));
      if (hit)
        problems.push(`${p.slug}: o texto menciona o fornecedor "${hit}".`);
    }
  }
  return problems;
}

export interface ProdutoHomeItem {
  slug: string;
  name: string;
  summary: string;
  featured: boolean;
  path: string;
  /** Menor preço entre os planos ativos; `null` sem preço (sem plano ativo). */
  priceFrom: number | null;
  pricePeriod: PublicSitePackageDTO["pricePeriod"] | null;
}

/** Monta os cards da home. Preço e período vêm do `SitePackage`, nunca da config. */
export function buildHomeItems(
  produtos: readonly ProdutoConfig[],
  packages: readonly PublicSitePackageDTO[],
): ProdutoHomeItem[] {
  const bySlug = new Map(packages.map((pkg) => [pkg.slug, pkg]));
  return produtosDaHome(produtos).map((p) => {
    const plans = p.planSlugs
      .map((slug) => bySlug.get(slug))
      .filter((pkg): pkg is PublicSitePackageDTO => pkg !== undefined);
    const priced = plans.filter(
      (pkg): pkg is PublicSitePackageDTO & { price: number } =>
        pkg.price !== null && pkg.price > 0,
    );
    const cheapest = priced.sort((a, b) => a.price - b.price)[0];
    return {
      slug: p.slug,
      name: p.name,
      summary: p.home?.summary ?? p.tagline,
      featured: p.home?.featured === true,
      path: produtoPath(p.slug),
      priceFrom: cheapest?.price ?? null,
      pricePeriod: cheapest?.pricePeriod ?? null,
    };
  });
}

/** Planos do produto, na ordem de `planSlugs`; plano inativo/ausente some. */
export function plansOf(
  produto: ProdutoConfig,
  packages: readonly PublicSitePackageDTO[],
): PublicSitePackageDTO[] {
  const bySlug = new Map(packages.map((pkg) => [pkg.slug, pkg]));
  return produto.planSlugs
    .map((slug) => bySlug.get(slug))
    .filter((pkg): pkg is PublicSitePackageDTO => pkg !== undefined);
}
