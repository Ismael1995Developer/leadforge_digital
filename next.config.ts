import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";
import path from "path";
import { fileURLToPath } from "url";

const bundleAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

// Evita o Next inferir o "workspace root" errado em Windows quando existe
// outro lockfile acima do projeto (ex.: C:\Users\...\package-lock.json),
// o que pode fazer o watcher tentar varrer o disco inteiro e quebrar o dev.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const nextConfig: NextConfig = {
  // Força a raiz correta do projeto para tracing/watcher.
  outputFileTracingRoot: __dirname,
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
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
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
    ];
  },
  // Redireciona URLs antigas (portfólio/e-commerce/serviços-dev) para as
  // páginas reais da LeadForge — evita 404 de links já indexados no Google.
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
