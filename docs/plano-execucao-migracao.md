# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-27  
**Branch:** `feat/fase-w-website-astro`  
**Estratégia:** um PR por fase — Fase 9 na main; Fase W neste branch.

## Concluído na main

| PR | Domínio | # |
| --- | --- | --- |
| 5.1–7.9 | notificacoes → observabilidade | 459–473 |
| 8.1–8.3 | onboarding…precifica | 476–478 |
| — | metas | 481 |
| 9 | financeiro, pagamentos, whatsapp, tickets, prospect, webhooks, cron | 482 |

## Neste branch (Fase W — Website Astro)

Site público em Astro (`WebSite/`), reusando `@website/*` via `@astrojs/react`.
`npm run build:site` verde.

| Escopo | Destino |
| --- | --- |
| Marketing (home, serviços, sobre, contato, políticas, atendimento, demos) | Astro |
| CRM WhatsApp IA (corpo async + Prisma) | Next até extrair SSR puro |
| Token / auth / checkout / chamados / pagamento | Next (reserva até Fase 11) |

Scripts: `npm run dev:site` / `npm run build:site` / `npm run preview:site`.

## Pendente depois do merge

Fase 10 (Docker/CI Nest) → 11 (remoção rotas Next reserva) → validação final
