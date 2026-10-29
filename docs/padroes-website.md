# Padrão de websites e SEO técnico — LeadForge

Site institucional, landing pages e páginas públicas. Complementa, sem
repetir:

- `WebSite/CLAUDE.md`: stack, onde cada peça mora, `spaceOverride` em página
  pública;
- `docs/arquitetura-pastas.md` ("Site Astro (Fase W)");
- `docs/padroes-ux-ui.md`: acessibilidade, layout shift e estados;
- `.claude/SEO/` (pacote local de auditoria SEO/AEO/GEO, **fora do Git**) e a
  skill `auditoria-seo` quando instalada na máquina. Sem o pacote, as regras
  abaixo continuam valendo.

**Como é servido hoje:** em produção as páginas públicas saem do Next
(`Front_End/src/app`, a imagem só builda o Next), usando componentes e
conteúdo de `WebSite/src`. O Astro (`WebSite/src/pages`, `npm run build:site`)
é o destino da Fase W. Regra de SEO vale para os dois runtimes.

## Obrigatório

### Indexação

1. **Página pública nova entra no sitemap** (`Front_End/src/app/sitemap.ts`,
   coberto por `sitemap.test.ts` e `sitemap.produtos.test.ts`) e não é
   bloqueada por `robots.ts` (`robots.test.ts`). Página por token (proposta,
   contrato, cobrança, checkout, chamado) e painel **nunca** entram no
   sitemap e levam `noindex`.
2. **Uma URL canônica por conteúdo.** URL antiga que muda vira redirect
   permanente em `Front_End/next.config.ts` (`redirects()`), nunca 404 nem
   conteúdo duplicado.
3. Página que não existe responde 404 de verdade, não 200 com "não
   encontrado".

### Metadados e dados estruturados

4. Toda página indexável tem `title` único (até ~60 caracteres), `description`
   (até ~160), canonical, Open Graph e idioma `pt-BR`.
5. Dados estruturados pelo componente `StructuredData`
   (`WebSite/src/components/shared/StructuredData.tsx`), descrevendo só o que
   está visível na página. FAQ visível usa `FaqSection`; trilha usa
   `Breadcrumbs`.
6. Texto e dados da página ficam em `WebSite/src/content/` (`WebSite/CLAUDE.md`),
   não espalhados no componente: é dali que título, descrição e schema saem.
7. Página para IAs: `WebSite/src/seo/llms.ts` (com teste) é atualizado quando
   muda a oferta ou a estrutura de serviços.

### Core Web Vitals e performance

8. Metas no percentil 75 do celular: **LCP ≤ 2,5 s, INP ≤ 200 ms, CLS ≤ 0,1**.
9. Imagem com dimensões (`next/image` ou `width`/`height`), formato moderno
   (WebP/AVIF já estão em `images.formats` do `next.config.ts`) e
   `priority` só na imagem principal acima da dobra. Imagem externa não passa
   pelo `/_next/image` (`remotePatterns: []` é decisão de segurança).
10. Fonte por `next/font` local, como em `Front_End/src/app/layout.tsx`; nada de
    CSS de fonte externo bloqueando a renderização.
11. Script de terceiros (analytics, pixel) carrega depois da interação ou de
    forma assíncrona e respeita o consentimento de cookies
    (`WebSite/src/features/`).
12. Componente pesado e interativo abaixo da dobra é carregado sob demanda.

### Acessibilidade

13. As regras de `docs/padroes-ux-ui.md` valem integralmente; a home e as
    páginas cobertas por `e2e/accessibility.spec.ts` não podem regredir.
14. Hierarquia de títulos sem saltos (um `h1` por página) e texto alternativo
    em toda imagem com conteúdo.

### Formulários públicos

15. Formulário de lead grava com `spaceOverride` explícito, tem proteção
    contra robô (Turnstile, `Front_End/src/app/api/turnstile`) e mostra
    sucesso e erro sem perder o que foi digitado.

### Como verificar

- Testes de sitemap, robots e `llms` passam no gate (são unitários).
- Página nova: conferir título, descrição, canonical e schema no HTML servido
  (`curl -s <url> | grep -E '<title>|canonical|ld\+json'`).
- Antes de publicar uma leva de páginas, auditoria com o pacote `.claude/SEO/`
  ou com a skill `auditoria-seo`, quando disponíveis.
- `e2e/performance.spec.ts` mede navegação e recursos localmente; o número de
  produção vem do Search Console / CrUX, não do teste local.

## Recomendações futuras (não bloqueiam entrega)

- Versionar um resumo das regras do `.claude/SEO/referencia/CHECKLIST.md`
  aplicáveis ao LeadForge, para que outro clone não dependa do pacote local.
- Teste automatizado que falhe se uma página pública não tiver `title`,
  `description` e canonical.
- Orçamento de performance (tamanho de JS por rota) no CI.
