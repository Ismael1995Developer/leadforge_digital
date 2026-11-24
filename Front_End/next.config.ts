import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Fica DENTRO do next.config: o Next 15 compila este arquivo sozinho e não
 * resolve import de outro .ts local (o build cai com MODULE_NOT_FOUND).
 *
 * Desvio de prefixos da API do Next para o backend NestJS (PR 4.2).
 *
 * Fase 11: as rotas Next desses prefixos foram removidas — o NestJS é a
 * única borda HTTP. Sem `API_NEST_*` no build, o painel recebe 404 nesses
 * caminhos. Lista canônica: `Back_end/infra/nest-api-prefixos.txt`.
 *
 *   API_NEST_URL       origem do NestJS na rede interna (ex.: http://api:4000)
 *   API_NEST_PREFIXOS  prefixos desviados, separados por vírgula (CSV do arquivo)
 *
 * Os `rewrites` do Next são avaliados no BUILD (vão para o manifesto de
 * rotas): ligar ou desligar um prefixo exige novo build da imagem do
 * Front_End. Rollback = imagem anterior com reservas (pré-Fase 11) ou
 * rebuild com prefixos + Nest saudável.
 *
 * Configuração inválida falha o build, alto — nunca desvia "mais ou menos".
 */

export interface DesvioApi {
  source: string;
  destination: string;
}

const PREFIXO_VALIDO = /^\/api\/[a-z0-9-]+(\/[a-z0-9-]+)*$/;
// O login (NextAuth) continua no Next até a fase de autenticação no backend.
const NUNCA_DESVIAR = ["/api/auth"];

export function desviosParaNest(
  env: Record<string, string | undefined> = process.env,
): DesvioApi[] {
  const url = env.API_NEST_URL?.trim();
  const prefixos = (env.API_NEST_PREFIXOS ?? "")
    .split(",")
    .map((p) => p.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (prefixos.length === 0) return [];
  if (!url) {
    throw new Error("API_NEST_PREFIXOS definido sem API_NEST_URL.");
  }

  let origem: URL;
  try {
    origem = new URL(url);
  } catch {
    throw new Error(`API_NEST_URL inválida: ${url}`);
  }
  if (origem.protocol !== "http:" && origem.protocol !== "https:") {
    throw new Error(`API_NEST_URL precisa ser http(s): ${url}`);
  }
  const base = url.replace(/\/+$/, "");

  return prefixos.flatMap((prefixo) => {
    if (!PREFIXO_VALIDO.test(prefixo)) {
      throw new Error(`Prefixo inválido para desvio: ${prefixo}`);
    }
    if (
      NUNCA_DESVIAR.some((p) => prefixo === p || prefixo.startsWith(`${p}/`))
    ) {
      throw new Error(`Prefixo não pode ser desviado (login): ${prefixo}`);
    }
    return [
      { source: prefixo, destination: `${base}${prefixo}` },
      {
        source: `${prefixo}/:caminho*`,
        destination: `${base}${prefixo}/:caminho*`,
      },
    ];
  });
}

const bundleAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

// Evita o Next inferir o "workspace root" errado em Windows quando existe
// outro lockfile acima do projeto (ex.: C:\Users\...\package-lock.json),
// o que pode fazer o watcher tentar varrer o disco inteiro e quebrar o dev.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// O app Next mora em Front_End/, mas importa código das outras áreas do
// monorepo (Back_end/src, WebSite/src) e o node_modules fica na raiz.
const RAIZ_DO_MONOREPO = path.join(__dirname, "..");

const nextConfig: NextConfig = {
  // Força a raiz correta do monorepo para tracing/watcher (e não um lockfile
  // acima do projeto).
  outputFileTracingRoot: RAIZ_DO_MONOREPO,
  // Mesma raiz para o Turbopack do `next dev`, que senão recusa arquivos de
  // fora de Front_End/.
  turbopack: { root: RAIZ_DO_MONOREPO },
  // Desliga a compressão gzip embutida do Next (default: true). Ela bufferiza
  // a resposta até fechar um bloco deflate, o que atrasa a entrega de cada
  // evento do SSE do WhatsApp (/api/painel/whatsapp/[account]/stream) — mesmo
  // com Content-Encoding correto, o navegador só via os eventos em rajadas.
  // O Nginx Proxy Manager na frente já pode comprimir o resto do site.
  compress: false,
  experimental: {
    // Só em `next dev`: o Segment Explorer das devtools embrulha cada layout
    // num nó extra no SSR que a hidratação não reproduz, e o useId do Radix
    // diverge (ex.: "Alterar tema" na sidebar). Produção nunca o renderiza.
    devtoolSegmentExplorer: false,
    // Compila TypeScript de fora de Front_End/ (Back_end/src, WebSite/src),
    // importado pelos aliases @backend/* e @website/*.
    externalDir: true,
  },
  images: {
    // Só imagens locais (`/public` e rotas `/api/public/...`): todo
    // `next/image` do projeto usa caminho local, e imagem externa (ex.:
    // screenshot do microlink) vai em `<img>` comum. Liberar host remoto
    // transforma `/_next/image` num proxy aberto que baixa e processa
    // qualquer arquivo da internet.
    remotePatterns: [],
    formats: ["image/webp", "image/avif"],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    // Ignorar erros de ESLint durante builds (especialmente em Docker)
    // Os erros ainda serão mostrados, mas não vão bloquear o build
    ignoreDuringBuilds: true,
  },
  // Headers de segurança (Fase 2 — login seguro). CSP estrita fica de fora por
  // ora para não quebrar scripts/estilos inline do Next.
  async headers() {
    return [
      // Feature-058.5: a página de embed da lista de espera fica de fora do
      // X-Frame-Options; quem pode embutir é o `frame-ancestors` do middleware.
      {
        source: "/((?!lista-espera/[^/]+/embed$).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      // Feature-045.13: mídia estática de `public/` (sem hash no nome) saía com
      // `max-age=0` — o Cloudflare não guardava (BYPASS) e cada visita baixava
      // de novo da VPS (33 MB só em /imgs, vídeos de até 17 MB). Um dia de
      // cache + 7 de `stale-while-revalidate`: arquivo trocado aparece em até
      // 1 dia (ou na hora, com outro nome). `/_next/static` já tem o próprio.
      ...[
        "/imgs/:path*",
        "/brand/:path*",
        "/portfolio/:path*",
        "/icon/:path*",
        "/favicon.ico",
        "/favicon-32.png",
        "/favicon-192.png",
        "/apple-touch-icon.png",
        "/icon.svg",
        "/og-image.jpg",
        "/logo-leadforge.png",
      ].map((source) => ({
        source,
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      })),
    ];
  },
  // Redireciona URLs antigas (portfólio/e-commerce/serviços-dev) para as
  // páginas reais da LeadForge — evita 404 de links já indexados no Google.
  // Prefixos da API já migrados para o NestJS (vazio = nada desviado). Antes
  // das rotas do app, para o prefixo desviado não cair na rota reserva do Next.
  async rewrites() {
    return { beforeFiles: desviosParaNest(), afterFiles: [], fallback: [] };
  },
  async redirects() {
    return [
      // "/servicos" era redirecionado para a âncora /#solucoes por não existir
      // página própria. Agora existe um hub real em /servicos, que concentra os
      // links internos para cada serviço — manter o redirect deixaria a página
      // inacessível e faria toda navegação interna passar por um 308.
      {
        source: "/servicos-dev",
        destination: "/servicos/desenvolvimento-moderno",
        permanent: true,
      },
      {
        source: "/servicos-dev/:path*",
        destination: "/servicos/desenvolvimento-moderno",
        permanent: true,
      },
      {
        source: "/criacao-de-sites",
        destination: "/servicos/desenvolvimento-moderno",
        permanent: true,
      },
      {
        source: "/servicos/desenvolvimento-web",
        destination: "/servicos/desenvolvimento-moderno",
        permanent: true,
      },
      {
        source: "/servicos/manutencao-sites",
        destination: "/servicos/wordpress",
        permanent: true,
      },
      {
        source: "/servicos/landing-page-personalizada",
        destination: "/servicos/desenvolvimento-moderno",
        permanent: true,
      },
      {
        source: "/servicos/autoridade-local-360",
        destination: "/servicos/gestor-trafego",
        permanent: true,
      },
      {
        source: "/servicos/consultoria",
        destination: "/#contato",
        permanent: true,
      },
      { source: "/servicos/energia-solar", destination: "/", permanent: true },
      { source: "/personal", destination: "/portfolio", permanent: true },
      {
        source: "/personal/:path*",
        destination: "/portfolio",
        permanent: true,
      },
      { source: "/loja", destination: "/", permanent: true },
      { source: "/loja/:path*", destination: "/", permanent: true },
      { source: "/produtos-digitais", destination: "/", permanent: true },
    ];
  },
};

export default bundleAnalyzer(nextConfig);
