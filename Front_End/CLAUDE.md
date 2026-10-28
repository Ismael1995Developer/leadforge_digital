# Front_End — regras da área

Complementa o `CLAUDE.md` da raiz; não repete as regras dele.

- **Stack:** TypeScript + TSX, Next.js 15 (App Router), React 19, Tailwind 3,
  Radix UI + `class-variance-authority`. Nada de JavaScript novo fora de
  config.
- **O que mora aqui:** painel (`src/app/(panel)/dashboard/**`), login, páginas
  por token, checkout e as rotas `src/app/api/**` fora de
  `Back_end/infra/nest-api-prefixos.txt` (Fase 11: esses prefixos só existem
  no Nest). Site institucional: Astro em `WebSite/`.
- **Componente antes de marcação.** Botão é `Button`, cartão é `Card`, grade
  de destaque é `BentoGrid`, página do painel abre com `PanelPage`, modal do
  painel é `panel/Modal`. Variação vira `variant`/prop do componente
  existente. Classe condicional com `cn()` (`src/utils/utils.ts`). Catálogo:
  `docs/padroes-de-reuso.md`.
- **Onde a peça nova mora:** primitivo em `src/components/ui/`, peça do painel
  usada por 2+ domínios em `src/components/panel/shared/`, peça de um domínio
  só em `src/components/panel/<dominio>/`.
- **A tela não decide** preço, total, desconto, permissão nem status: mostra
  o que o backend calculou (`@backend/lib/<dominio>/`).
- **Importe** com `@frontend/...` ou `@/...` dentro da área, `@backend/...` e
  `@website/...` para as outras. Componente só importa módulo **puro** de
  `@backend/lib` (`test/architecture.test.ts` trava isso).
- **Mudança de UI** só está pronta depois de vista no navegador.
