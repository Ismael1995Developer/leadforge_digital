# Feature-021 — Gestão SaaS, onda 3 (organização, crescimento, relacionamento)

| Campo        | Valor                                                                      |
| ------------ | -------------------------------------------------------------------------- |
| Status       | Em execução (021.1 feita; 021.2 a 021.8 pendentes)                         |
| Área         | Back_end + Front_End / database: migrations aditivas por etapa             |
| Branch       | `feat/feature-021-gestao-saas-relacionamento`                              |
| Criado em    | 2026-11-11                                                                 |
| Responsável  | proprietário (pedido) / Claude (execução por etapa)                        |
| Relacionados | Feature-019 (decisões G-1 a G-6), 020                                      |

## 1. Objetivo

Fechar o ciclo de relacionamento com o cliente SaaS: convites e papéis,
base de conhecimento, onboarding, satisfação, risco de cancelamento, votação
de funcionalidades, indicações e afiliados e chat com a LeadForge.

## 2. Escopo

- **Entra:** as sete entregas abaixo, nas abas Suporte e Crescimento e nas
  telas do `/flow`.
- **Fica de fora:** pagamento real de comissão (depende da cobrança ligada);
  websocket (o chat usa polling); Tickets multi-tenant.

## 3. O que já existe e será reutilizado

| Necessidade        | Existente                                                         | Decisão                                          |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------ |
| Convite            | `ClientHubInvite` (`client-hub/invite.ts`), `sendEmail`           | Reusar o padrão de token                         |
| Equipe e assento   | `equipe.controller.ts`, `withQuota`, `countTenantSeats`           | Reusar; assento consumido só ao aceitar          |
| Risco              | `deriveSaasCrmStage`, `createNotificationsIdempotent`             | Reusar                                           |
| Recompensa         | `grantAddon`, `SaasPromotionGrant`                                | Reusar                                           |
| Atribuição         | `crm/acquisition-attribution.ts` (`INDICACAO`)                    | Estender com código de indicação                 |
| Chat               | `Conversation`/`Message`, inbox `AtendimentoView`                 | Reusar com canal `flow`                          |
| Ajuda, NPS, ideias | não existem (só a nota 1–5 do fechamento de ticket)               | Peças novas, justificadas na execução            |

## 4. Etapas de entrega

| Etapa | Entrega                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| 021.1 | Convite de membro por e-mail (idempotente, assento só ao aceitar) e papéis titular, administrador e membro                      |
| 021.2 | `SaasHelpArticle` (texto sanitizado, categoria, publicado, soft delete), editor na aba Suporte, `/flow/ajuda` com busca           |
| 021.3 | Onboarding como checklist derivado de fatos (sem tabela); `SaasNpsResponse` com pesquisa trimestral em cartão de canto            |
| 021.4 | Pontuação de risco pura (acesso, uso, inadimplência, NPS), lista na Visão geral e alerta à equipe                                 |
| 021.5 | `SaasFeatureIdea` e `SaasFeatureVote` (único por usuário), `/flow/ideias`, moderação na aba Crescimento (lançada vira novidade)  |
| 021.6 | Código de indicação por organização, atribuição no cadastro (`?ref`), recompensa via `grantAddon` quando a indicada vira paga; afiliado com comissão registrada a pagar |
| 021.7 | Chat cliente ↔ LeadForge por polling, atendido na inbox existente                                                               |
| 021.8 | Fechamento: navegador, docs, `make check`, PR                                                                                   |

## 5. Segurança e regras

Rotas de gestão `requireMasterAdmin`; rotas do `/flow` `@TenantScoped` com
teste A × B e IDOR; convite com token de uso único e expiração; texto de artigo
e ideia sanitizado; recompensa e comissão idempotentes e em transação; efeito
colateral (e-mail, alerta) nunca derruba a ação. Migrations aditivas com
`down.sql`. Percorrer `cybersecurity/padrao-de-seguranca.md` em 021.1 (conta e
permissão) e 021.6 (dinheiro).

## 6. UX/UI

Quatro estados, 360 e 1280 px, teclado, contraste AA; pesquisa e cartões de
canto seguem as regras de não-intrusão da Feature-019.

## 7. Validação

Focados por etapa; ao fechar a onda, navegador e um `make check`, depois push
e PR.

## 8. Andamento

| Data       | Etapa | Entregue      | PR | Observação            |
| ---------- | ----- | ------------- | -- | --------------------- |
| 2026-11-11 | Plano | Plano escrito | —  | Aguarda a Feature-020 |
| 2026-11-11 | 021.1 | Convite de membro por e-mail e papéis. `TenantMembership.role` ganha `manager` (administrador) sem mudar coluna; regra pura em `lib/saas-team/roles.ts` (administrador convida e desliga só membro; titular tudo; ninguém desliga o titular). **Migration aditiva** `20261118120000_saas_member_invites` (+ `down.sql`; tabela `SaasMemberInvite`, só hash do token), aplicada só no `leadforge_test`, diff vazio; **não aplicada no `leadforge_dev`**. Reusa `hashInviteToken`/TTL 72 h do Hub, `withQuota` e `countTenantSeats`: assento só ao ACEITAR, aceite cria conta + vínculo na mesma transação, uso único sob lock, reenvio revoga o convite aberto. Rotas Nest `GET/POST /api/painel/equipe/convites`, `DELETE .../convites/:id` (titular ou administrador; criar conta com senha segue só do titular); públicas Next `GET/POST /api/auth/convite` (limite por IP, mensagem única para convite inválido) e página `/convite`; tela `/flow/equipe` com convidar, pendentes e revogar. 6 testes de integração (hash, reenvio, papéis, A × B, uso único, assento, corrida, desligar) + 4 unitários; testes do Flow ajustados | — | Sem Turnstile no aceite (token de 256 bits + limite por IP). Não visto no navegador. Ollama não usado |
