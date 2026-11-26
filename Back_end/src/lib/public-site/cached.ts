/**
 * Leituras do banco das páginas públicas do site, com cache de 60 s no
 * processo (Feature-045.13).
 *
 * A home e as landings não chamam isto no render: o navegador busca
 * `/api/public/site`. O cache de 60 s fica nessa rota, para cada visita e
 * cada robô não repetirem as mesmas consultas ao Postgres, que roda com um
 * quarto de núcleo. Efeito aceito: uma edição em Comercial >
 * Website / Combos Site leva até 1 minuto para aparecer no site.
 *
 * Desligado nos testes (cada caso simula o próprio banco).
 */
import { withCache } from "@backend/lib/shared/ttl-cache";
import { listActiveClientLogosForDisplay } from "@backend/lib/clientLogos/repository";
import {
  getPlatformVideosConfig,
  getProvaSocialStatsForDisplay,
  getVideoDemoConfig,
} from "@backend/lib/provaSocial/repository";
import { listPublicSitePackages } from "@backend/lib/sitePackages/repository";

export const PUBLIC_SITE_CACHE_TTL_MS = 60_000;

function cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
  if (process.env.VITEST) return compute();
  return withCache(`site:${key}`, PUBLIC_SITE_CACHE_TTL_MS, compute);
}

type PackageFilter = Parameters<typeof listPublicSitePackages>[0];

export function cachedPublicSitePackages(filter: PackageFilter) {
  return cached(`packages:${JSON.stringify(filter ?? {})}`, () =>
    listPublicSitePackages(filter),
  );
}

export function cachedProvaSocialStats() {
  return cached("prova-social", () => getProvaSocialStatsForDisplay());
}

export function cachedClientLogos() {
  return cached("client-logos", () => listActiveClientLogosForDisplay());
}

export function cachedVideoDemoConfig() {
  return cached("video-demo", () => getVideoDemoConfig());
}

export function cachedPlatformVideosConfig() {
  return cached("platform-videos", () => getPlatformVideosConfig());
}
