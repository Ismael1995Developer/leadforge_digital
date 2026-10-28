# Feature-003 — Fase 11: remover reservas Next dos prefixos Nest

| Campo        | Valor                                              |
| ------------ | -------------------------------------------------- |
| Status       | Implementada                                       |
| Área         | Front_End / Back_end / docs / test                 |
| Branch       | `feat/fase-11-remover-reservas-next`               |
| Criado em    | 2026-10-28                                         |
| Relacionados | `docs/plano-execucao-migracao.md`, Fase 10 (#489)  |

## 1. Objetivo

Eliminar as rotas Next que só existiam como reserva dos prefixos já
desviados para o NestJS, deixando o Nest como única borda HTTP desses
caminhos.

## 2. Escopo

- **Entra:** apagar `route.ts` + testes co-localizados sob
  `nest-api-prefixos.txt`; adaptar testes de integração; docs/DX.
- **Fica de fora:** auth, páginas/API por token, public/machine/internal fora
  da lista, painel UI; validação final em produção (checklist pós-merge).

## 3. Arquitetura

- Rewrite no build (`API_NEST_*`) permanece — sem Nest no build, esses
  caminhos dão 404 (comportamento documentado).
- Testes HTTP usam `test/nest-as-response.ts` + controllers Nest.

## 4. Andamento

- [x] Script idempotente de remoção
- [x] Remoção das reservas (`LEFT=0`)
- [x] Adapter de testes Nest + migração financeiro/precifica/faturamento
- [x] Paridade agendador ↔ CronController
- [x] Matriz de permissões + no-ai-guard apontam para controllers Nest
- [x] Gate: estático + unit + SMTP + build OK; flake de integração sob carga
      (passa isolado — `docs/plano-execucao-migracao.md`)
- [ ] PR / merge
