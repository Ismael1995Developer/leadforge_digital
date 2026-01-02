import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";

const bundleAnalyzer = withBundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const nextConfig: NextConfig = {
  images: {
    domains: ["ismael-correia.dev"],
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
