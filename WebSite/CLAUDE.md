# WebSite — regras da área

Complementa o `CLAUDE.md` da raiz; não repete as regras dele.

- **Stack:** Astro + React (`@astrojs/react`), TypeScript + TSX, Tailwind
  com a config do `Front_End`. Fase W na `main` (PRs #483–#488). Detalhes:
  `docs/arquitetura-pastas.md` ("Site Astro").
- **Não importe o `Front_End`** (`@frontend/...` ou `@/...`):
  `test/architecture.test.ts` barra, e a lista de exceções antigas só pode
  diminuir.
- **O que mora aqui:** site institucional, landing pages, `content/` (textos
  e dados), `features/` (ex.: consentimento de cookies) e os componentes das
  telas por token (`components/public/`, `pagamentos/`), que continuam
  servidas pelo Next.
- **No Astro:** página em `src/pages/**/*.astro`, layout em `src/layouts/`,
  tela interativa como view React em `src/views/`. Não reescreva em `.astro`
  um componente React que já existe.
- **Componente antes de marcação:** use os primitivos do próprio site em
  `components/ui/` (`Section`, `Container`, `ScrollReveal`), o `cn()` de
  `utils/cn.ts` e `components/shared/` (`LeadCtaButton`, `LeadDialog`,
  `FaqSection`, `Breadcrumbs`, `StructuredData`). Primitivo que faltar (ex.:
  botão) é criado uma vez em `components/ui/`. Bloco de página novo vai em
  `components/sections/`; peça usada por 2+ páginas, em `components/shared/`.
  Catálogo: `docs/padroes-de-reuso.md`.
- **Portável entre os dois runtimes:** componente novo não depende de `next/*`
  sem shim em `src/shims/`, e texto fica em `content/`, não no componente.
- **Página pública nunca assume o espaço** por omissão: passe `spaceOverride`
  ao gravar lead ou registro.
- SEO: as skills e guias em `.claude/SEO/` (auditoria antes de publicar).
