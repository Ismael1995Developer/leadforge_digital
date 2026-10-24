# WebSite

Área **pública**: o site institucional, as landing pages e as páginas que o
cliente final abre por link com token.

O código ainda mora em `src/` (ver `docs/arquitetura-pastas.md`, etapas 2 e 3).
Esta pasta marca o destino e lista o que pertence a ela:

- Site: `src/app/page.tsx`, `servicos`, `sobre`, `portfolio`, `contato`,
  `politicas`, `diagnostico`, `ferramentas`, `crm-whatsapp-ia-lp`
- Páginas por token: `proposta`, `contrato`, `cobranca`, `pagamento`,
  `aprovar-planejamento`, `abrir-chamado`, `chamados`
- `src/components/sections/**`, `public/**`, `portfolio-demos/**`
- `src/content/**`, `src/app/sitemap.ts`, `src/app/robots.ts`

Regra: página pública nunca assume o espaço por omissão. Passe o espaço
explicitamente (`spaceOverride`) para o registro não cair no espaço errado.
