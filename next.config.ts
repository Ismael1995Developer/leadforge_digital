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
  images: {
    domains: ["ismael-correia.dev", "word.ismaelcode.dev.br"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**", // Permite qualquer domínio HTTPS
      },
      {
        protocol: "http",
        hostname: "**", // Permite qualquer domínio HTTP
      },
    ],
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
};

export default bundleAnalyzer(nextConfig);
