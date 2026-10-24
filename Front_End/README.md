# Front_End

Área do **sistema**: o painel autenticado que a equipe usa no dia a dia.

- `src/components/panel/**` — telas do painel, por domínio
- `src/components/ui/**` — componentes base (botão, cartão, modal…), usados também pelo site
- `src/components/tickets/**`, `forms/**`, `propostas/**`, `TurnstileWidget.tsx`
- `src/hooks/` — hooks de interface

As rotas e páginas em si ficam em `Front_End/src/app/(panel)/dashboard/**` (o Next exige
`app/` em `src/`). Importe com `@frontend/...`.

Regra: componente de tela não decide preço, total, desconto, permissão nem
status. Isso é recalculado pelo backend (`@backend/lib/<dominio>/`).

Mapa completo: `docs/arquitetura-pastas.md`.
