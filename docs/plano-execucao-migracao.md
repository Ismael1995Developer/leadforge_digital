# Plano de execução — migração arquitetural LeadForge

**Última atualização:** 2026-10-27  
**Branch:** `feat/fase-10-nest-docker`  
**Estratégia:** um PR por fase — Fase W na main; Fase 10 neste branch.

## Concluído na main

| PR | Domínio | # |
| --- | --- | --- |
| 5.1–7.9 | notificacoes → observabilidade | 459–473 |
| 8.1–8.3 | onboarding…precifica | 476–478 |
| — | metas | 481 |
| 9 | financeiro, pagamentos, whatsapp, tickets, prospect, webhooks, cron | 482 |
| W | Website Astro + fixes CI | 483–488 |

## Neste branch (Fase 10 — Docker/CI Nest)

Coloca o NestJS em produção na rede interna do compose e desvia os prefixos
migrados no **build** do Next (`API_NEST_URL` + `API_NEST_PREFIXOS`).

| Entrega | Onde |
| --- | --- |
| Imagem `leadforge-api` | `Back_end/infra/docker/Dockerfile.api` |
| Serviço `api` no compose VPS | `docker-compose.yml` (rede `db_internal`) |
| CD build/push website + api | `.github/workflows/main.yml` |
| Lista de prefixos | `Back_end/infra/nest-api-prefixos.txt` |
| Host em container | `NEST_HOST=0.0.0.0` (`main.ts`) |

Rotas por token / auth / checkout continuam no Next até a Fase 11.
Rollback do desvio = rebuild do website com `API_NEST_PREFIXOS` vazio (ou imagem anterior).

## Pendente depois do merge

Fase 11 (remoção rotas Next reserva) → validação final
