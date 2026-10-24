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
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Sandbox de testes — não vai para produção (ver src/app/_dev/README.md)
      "src/app/_dev/**",
      // Serviço wpp-gateway: projeto Node separado, com tsconfig/lint próprios.
      "Back_end/gateway/**",
      // Worker de prospecção: projeto Python separado — o .venv local carrega
      // JS vendorizado (driver Node do Playwright) que não é nosso código.
      "Back_end/workers/**",
    ],
  },
  {
    files: ["scripts/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];

export default eslintConfig;
