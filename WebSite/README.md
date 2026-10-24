# WebSite

Área **pública**: o site institucional, as landing pages e as páginas que o
cliente final abre por link com token.

- `src/components/sections/**`, `layout/**`, `shared/**`, `templates/**`,
  `plataforma/**`, `portfolio-demos/**`, `diagnostico/**`, `ferramentas/**`
- `src/components/public/**` e `pagamentos/**` — telas por token (proposta,
  contrato, cobrança, planejamento) e checkout
- `src/content/**` — textos e dados do site
- `src/features/**` — funcionalidades do site (ex.: consentimento de cookies)

As rotas e páginas em si ficam em `Front_End/src/app/**` (o Next exige `app/` em `src/`).
Importe com `@website/...`.

Regra: página pública nunca assume o espaço por omissão. Passe o espaço
explicitamente (`spaceOverride`) para o registro não cair no espaço errado.

Mapa completo: `docs/arquitetura-pastas.md`.
