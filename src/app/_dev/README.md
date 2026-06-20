# /dev — Ambiente de testes isolados

Páginas e rotas aqui são só para desenvolvimento e testes. Não use em produção.

## Estrutura sugerida

- **`/dev`** — índice e testes gerais (ex.: `page.tsx` com CookieBanner, Button)
- **`/dev/components`** — testes de componentes de UI (botões, cards, etc.)
- **`/dev/layouts`** — testes de layouts (header, footer, seções)
- **`/dev/pages`** — esboços de páginas completas

Cada subpasta pode ter seu próprio `page.tsx` e, se precisar, um `layout.tsx` específico.
