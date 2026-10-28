# WebSite — regras da área

Complementa o `CLAUDE.md` da raiz; não repete as regras dele.

- **Stack:** Astro + React (`@astrojs/react`), TypeScript + TSX, Tailwind
  compartilhado com o `Front_End`. Migração em andamento (Fase W, branch
  `feat/fase-w-website-astro`); até o merge, o site em produção ainda é
  renderizado pelo Next. Detalhes: `docs/arquitetura-pastas.md` ("Site
  público em Astro").
- **O que mora aqui:** site institucional, landing pages, `content/` (textos
  e dados), `features/` (ex.: consentimento de cookies) e os componentes das
  telas por token (`components/public/`, `pagamentos/`), que continuam
  servidas pelo Next.
- **No Astro:** página em `src/pages/**/*.astro`, layout em `src/layouts/`,
  tela interativa como view React em `src/views/`. Não reescreva em `.astro`
  um componente React que já existe.
- **Componente antes de marcação:** use `ui/` do `Front_End` (`Button`,
  `Card`, `BentoGrid`, `Section`, `Container`) e `components/shared/`
  (`LeadCtaButton`, `LeadDialog`, `FaqSection`, `Breadcrumbs`,
  `StructuredData`). Bloco de página novo vai em `components/sections/`; peça
  usada por 2+ páginas, em `components/shared/`. Catálogo:
  `docs/padroes-de-reuso.md`.
- **Portável entre os dois runtimes:** componente novo não depende de `next/*`
  sem shim em `src/shims/`, e texto fica em `content/`, não no componente.
- **Página pública nunca assume o espaço** por omissão: passe `spaceOverride`
  ao gravar lead ou registro.
- SEO: as skills e guias em `.claude/SEO/` (auditoria antes de publicar).
