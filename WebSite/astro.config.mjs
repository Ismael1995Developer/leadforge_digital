/**
 * Astro do site público (Fase W).
 *
 * Reusa componentes React de `WebSite/src` e UI de `Front_End/src` via
 * `@astrojs/react`. Imports `next/*` dos componentes viram shims locais —
 * o painel e as rotas por token continuam no Next.
 */
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwind from "@astrojs/tailwind";
import node from "@astrojs/node";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const websiteSrc = path.join(raiz, "WebSite", "src");
const shims = path.join(websiteSrc, "shims");

export default defineConfig({
  srcDir: "./src",
  publicDir: path.join(raiz, "Front_End", "public"),
  outDir: "./dist",
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [
    react(),
    tailwind({
      applyBaseStyles: false,
      configFile: path.join(raiz, "Front_End", "tailwind.config.js"),
    }),
  ],
  vite: {
    resolve: {
      alias: [
        { find: "@website", replacement: websiteSrc },
        { find: "@frontend", replacement: path.join(raiz, "Front_End", "src") },
        { find: "@backend", replacement: path.join(raiz, "Back_end", "src") },
        { find: "@", replacement: path.join(raiz, "Front_End", "src") },
        { find: "next/link", replacement: path.join(shims, "next-link.tsx") },
        { find: "next/image", replacement: path.join(shims, "next-image.tsx") },
        {
          find: "next/navigation",
          replacement: path.join(shims, "next-navigation.ts"),
        },
        {
          find: "next/script",
          replacement: path.join(shims, "next-script.tsx"),
        },
        {
          find: "next/font/local",
          replacement: path.join(shims, "next-font-local.ts"),
        },
        // Por último: qualquer outro `next` / `next/...` → stub (não o pacote real).
        {
          find: /^next(\/.*)?$/,
          replacement: path.join(shims, "next-stub.ts"),
        },
      ],
    },
    ssr: {
      external: [
        "@prisma/client",
        ".prisma/client",
        "sharp",
        "@img/sharp-win32-x64",
      ],
      noExternal: [],
    },
    optimizeDeps: {
      exclude: ["next", "sharp"],
    },
  },
  server: { port: 4321 },
});
