# Feature-041 — Plano e extras do LegisPro por API

| Campo        | Valor                                                               |
| ------------ | ------------------------------------------------------------------- |
| Status       | Em execução                                                         |
| Área         | Front_End (rota de máquina) + Back_end/lib + repositório `legispro` |
| Branch       | `feat/feature-041-legispro-plano-extras-api`                        |
| Criado em    | 2026-11-17                                                          |
| Responsável  | dono (pedido) / Claude (execução)                                   |
| Relacionados | Feature-029 §14 (029.5), Feature-027.5 (ponte da IA), Feature-033   |

## 1. Objetivo

Hoje o cartão "Plano e cobrança" do LegisPro abre a LeadForge em outra aba.
Passa a abrir uma tela dentro do painel (Configurações), que mostra plano,
status, ciclo, próxima cobrança e faturas buscados por API. Um cartão separado,
"Upgrade e serviços extras", mostra o que dá para contratar. Cada tela só
trata do seu assunto, com seta de voltar para Configurações.

## 2. Escopo

- **Entra:** rotas de máquina de leitura na LeadForge; cliente e rotas
  `/api/painel/plano` e `/api/painel/plano/extras` no LegisPro; duas páginas
  internas; remoção do cartão externo e da página provisória atual.
- **Fica de fora:** o pagamento e a contratação em si (exigem sessão do
  titular, 2FA e Mercado Pago): o botão "Contratar" leva à LeadForge na mesma
  aba. Contratar dentro do LegisPro seria a 029.5 completa (feature própria).

## 3. Fluxo atual

- Cartão externo: `legispro/src/components/painel/ConfiguracoesGrade.tsx` usa
  `LEADFORGE_PLANO_URL`. Em 2026-11-17 foi trocado por uma página provisória
  (`PlanoCobrancaPagina.tsx`, sem commit) que só tem botões para a LeadForge.
- Dados do titular: `getStatus(userId)` em
  `Back_end/src/lib/saas-billing/self-service.ts:400` (exige sessão e
  `resolveHolder`); oferta: `getOrganizationOffer` (:496) e `getPublicOffer`.
- Ponte de máquina existente:
  `Front_End/src/app/api/platform/legispro/ia/route.ts` (`platformSecretValid`
  - `legisproOrganizationForSlug`, slug `org-<id>`); cliente
    `legispro/src/lib/ia/leadforge-client.ts`.
- A LeadForge bloqueia iframe (`X-Frame-Options: SAMEORIGIN`,
  `Front_End/next.config.ts:140`): embutir a página não é opção.

## 4. O que já existe e será reutilizado

| Necessidade                         | Existente                                                                         | Decisão                                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Autenticação de máquina             | `platformSecretValid`, `legisproOrganizationForSlug`                              | Usar                                                                                                     |
| Cliente HTTP da ponte               | `call()` em `leadforge-client.ts` (privado)                                       | Estender: exportar e reusar para os novos GETs                                                           |
| Montar plano/assinatura             | `subscriptionView`, `withProductAndCharges`, `rightsSummary` (`self-service.ts`)  | Estender: extrair a leitura por `organizationId` (hoje presa a `userId`); `getStatus` passa a chamá-la, sem mudar o comportamento |
| Catálogo de extras, serviços, upgrade | `getPublicOffer`, `toPublicOffer`, `pickUpgrade`                                | Usar                                                                                                     |
| Cartão, ícone e voltar no LegisPro  | `ConfiguracoesGrade`, `SETTINGS_TONES`, padrão de `ConfiguracaoSecao`             | Usar                                                                                                     |
| Resposta de erro                    | `aiResponse` / `handleApiError`                                                   | Usar o equivalente da ponte                                                                              |

Busca prévia: não há rota de máquina de plano/fatura nem tela equivalente no
LegisPro; só a da IA (status) e a página provisória acima.

## 5. Arquitetura escolhida

- LeadForge: `GET /api/platform/legispro/plano?tenantSlug=` e
  `GET /api/platform/legispro/extras?tenantSlug=` (route handlers finos do
  Next); regra em `Back_end/src/lib/saas-billing` (leitura por organização).
- LegisPro (Next.js): rotas `/api/painel/plano` e `/api/painel/plano/extras`
  (ADMIN + tenant) que chamam a ponte; páginas
  `/painel/configuracoes/plano-e-cobranca` e
  `/painel/configuracoes/upgrade-extras`.
- Sem tabela, sem dependência nova, sem migration.
- Alternativas descartadas: iframe (bloqueado); duplicar a lógica de cobrança
  no LegisPro (a cobrança é da LeadForge); página única com as duas seções (o
  dono pediu cada assunto separado).

## 6. Regras de negócio

- A LeadForge é a fonte de preço, plano e status; o LegisPro só exibe.
- Valores vêm de `getPublicOffer` (só preço `approved`); sem preço publicado o
  item não aparece (nunca inventa número).
- Resposta mínima: sem dado de pagamento (link ou QR do Mercado Pago, token,
  e-mail do titular). Faturas: valor, vencimento, período e situação.
- Contratar abre a LeadForge (sessão, 2FA e cobrança lá).

## 7. Dados e migrations

Não se aplica (só leitura).

## 8. Segurança

- Guard: `x-platform-secret` (máquina) na LeadForge; `requireTenant` e ADMIN
  no LegisPro. Segredo só em variável de ambiente, nunca no navegador.
- Tenant: organização pelo slug `org-<id>` vinculado ao `erp_juridico`; outro
  slug devolve 404, sem vazar existência.
- Zod no `tenantSlug`; timeout e erro tratados (a tela mostra "indisponível").
- Sem log de dado pessoal nem de payload; resposta `no-store`.
- Dinheiro, idempotência, transação: não se aplica (leitura).
- Testes obrigatórios: segredo errado = 401; slug de outra organização não
  retorna dados.

## 8.1 UX/UI e performance

- Duas telas com seta "← Configurações", título e estados: carregando, erro
  (com "tentar de novo"), vazio (sem plano ou sem extras) e sucesso.
- Plano e cobrança: plano, status, ciclo, próxima cobrança, faturas e botão
  "Gerenciar na LeadForge". Upgrade: próximo plano, extras e serviços com
  preço e botão "Contratar".
- Cartão "Upgrade e serviços extras" com ícone de foguete na grade.
- Uma chamada por tela; sem N+1 (as consultas já usam `include` e `take`).

## 9. Etapas de entrega

| Etapa | Objetivo                                                                    | Arquivos prováveis                                                  | Risco                       | Critério de aceite                          |
| ----- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------- | ------------------------------------------- |
| 041.1 | LeadForge: leitura por organização + rotas de máquina plano/extras + testes | `self-service.ts`, `api/platform/legispro/{plano,extras}/route.ts`  | Médio (mexe no `getStatus`) | 401/404/200; `getStatus` com resposta idêntica |
| 041.2 | LegisPro: cliente da ponte + rotas `/api/painel/plano*` + testes            | `leadforge-client.ts`, `api/painel/plano/**`                        | Baixo                       | Só ADMIN; erro vira "indisponível"          |
| 041.3 | LegisPro: telas Plano e cobrança / Upgrade e extras, cartões, voltar        | `ConfiguracoesGrade.tsx`, páginas, componentes                      | Baixo                       | Conferido no navegador                      |

## 10. Validação

`check-rapido` por etapa; `make check` no fim (LeadForge). LegisPro: lint,
typecheck e vitest. A 041.3 é conferida no navegador (localhost:3200).

## 11. Riscos e pontos em aberto

1. Faturas: mostrar só as 3 últimas cobranças (o que `getStatus` já carrega)
   ou o histórico completo? Sugestão: 3 últimas agora.
2. Mostrar também os serviços de pagamento único (implantação, treinamento) na
   tela de Upgrade? Sugestão: sim.
3. A ponte do LegisPro precisa de `LEADFORGE_BRIDGE_URL` e
   `LEGISPRO_PLATFORM_SECRET` (como a IA); localmente não estão no `.env`.
4. `LEADFORGE_PLANO_URL` continua só para os botões "Gerenciar" e "Contratar".
5. Os serviços só aparecem se a 029.4 estiver em produção.

## 12. Andamento

| Data       | Etapa | Entregue                            | PR  | Observação                                                                    |
| ---------- | ----- | ----------------------------------- | --- | ----------------------------------------------------------------------------- |
| 2026-11-17 | Plano | Plano aprovado; decisões: 3 últimas faturas, serviços únicos na tela de Upgrade, `.env` local ligado | — | Pedido junto: seta de voltar em todas as telas de Configurações e OAB adicional (vira a Feature-042) |
| 2026-11-17 | 041.1 | `saas-legispro-bridge/plan-view.ts` (projeção mínima, sem dado de pagamento) + rotas `/api/platform/legispro/{plano,extras}` sobre a casca `read-route.ts` (segredo, slug, teto, erro genérico) | — | Desvio: não reaproveita `subscriptionView`, que carrega link/QR de pagamento; `getStatus` ficou intocado. 4 testes |
| 2026-11-17 | 041.2 | LegisPro: `fetchPlanoView`/`fetchExtrasView` no cliente da ponte, `plano-route.ts` (ADMIN + tenant, `available:false` sem ponte ou com falha) e rotas `/api/painel/plano{,/extras}` | — | 6 testes |
| 2026-11-17 | 041.3 | LegisPro: telas "Plano e cobrança" e "Upgrade e serviços extras" (casca `PlanoExtrasShell` com carregando/erro/sucesso), cartão com foguete, cartões aparecem quando a ponte está configurada; `VoltarConfiguracoes` extraído e aplicado em Importação e exportação, Parceiros e nas seções | — | Conferido no navegador (Playwright) com um simulador da LeadForge na 3100: dados, seta de voltar e console sem erro. Ajustes de servidor em `docs/servidor-ajustes-pendentes.md` |
