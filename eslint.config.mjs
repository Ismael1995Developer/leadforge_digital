import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "Front_End/.next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "Front_End/next-env.d.ts",
      // Sandbox de testes — não vai para produção (ver Front_End/src/app/_dev/README.md)
      "Front_End/src/app/_dev/**",
      // Serviço wpp-gateway: projeto Node separado, com tsconfig/lint próprios.
      "Back_end/gateway/**",
      // Worker de prospecção: projeto Python separado — o .venv local carrega
      // JS vendorizado (driver Node do Playwright) que não é nosso código.
      "Back_end/workers/**",
      // Worktrees locais (cópias do repo — Vitest já ignora).
      ".worktrees/**",
      // Dumps/snapshots locais — nunca no gate.
      ".backups/**",
      // Repositórios jurídicos locais, com Git próprio (Bug-017).
      "erp-juridico/**",
      "legispro/**",
      // Relatórios do gate e sondas temporárias, fora do Git (.gitignore).
      ".make-reports/**",
      // Site Astro: shims Next, islands e páginas — lint pelo build:site; regras
      // @next/* não se aplicam aqui. Content/components @website seguem no gate.
      "WebSite/dist/**",
      "WebSite/.astro/**",
      "WebSite/src/pages/**",
      "WebSite/src/layouts/**",
      "WebSite/src/views/**",
      "WebSite/src/shims/**",
      "WebSite/src/content.config.ts",
      "WebSite/src/env.d.ts",
    ],
  },
  {
    // O app Next mora em Front_End/ (as regras do plugin procuram `app/` e
    // `pages/` a partir daqui).
    settings: { next: { rootDir: "Front_End/" } },
  },
  {
    files: ["scripts/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];

export default eslintConfig;
