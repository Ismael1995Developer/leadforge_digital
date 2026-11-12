# Feature-021 — Gestão SaaS, onda 3 (organização, crescimento, relacionamento)

| Campo        | Valor                                                                      |
| ------------ | -------------------------------------------------------------------------- |
| Status       | Implementada e mergeada (#549/#550); fechamento (navegador, migrations no dev) na Feature-022.10               |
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
| 2026-11-12 | 021.2 | Base de conhecimento. `SaasHelpArticle` (migration `20261118130000`; texto puro, tags removidas na entrada, publicado, ordem, soft delete). Nest `api/painel/saas/ajuda` (Master), editor na aba Suporte, `GET api/flow/ajuda` (só publicados; busca por título e texto, assunto) e `/flow/ajuda`. 4 unitários + 1 integração | — | Peça nova: não havia base de conhecimento (só o `FlowNovidades`, que é outro conteúdo). Não visto no navegador |
| 2026-11-12 | 021.3 | Onboarding e satisfação. Checklist **sem tabela**, derivado de fatos do tenant (contato, negócio, tarefa, arquivo, mais de um membro) em `GET api/flow/onboarding`, cartão em `/flow` que some ao completar. `SaasNpsResponse` (migration `20261118140000`; nota 0–10 com `CHECK`, único por pessoa e trimestre): cartão de canto, devida só depois de 14 dias de conta, "Agora não" lembrado por trimestre (localStorage), Esc fecha. 6 unitários + 3 integração | — | Peça nova: só existia a nota 1–5 do fechamento de ticket. Não visto no navegador |
| 2026-11-12 | 021.4 | Risco de cancelamento. Regra pura `lib/saas-risk/score.ts` (acesso, uso nos 30 dias, inadimplência, NPS; organização com menos de 7 dias não é julgada; pesos numa constante). Lista na Visão geral (`GET api/painel/saas/risco`) e rotina diária `saas-risco-alertar` (09:30) que avisa os Masters por `createNotificationsIdempotent`, uma vez por organização e semana. 6 unitários + 2 integração | — | Reusa `createNotificationsIdempotent` e `logCommercialEvent`; sem tabela. Não visto no navegador |
| 2026-11-12 | 021.5 | Ideias e votos. `SaasFeatureIdea`/`SaasFeatureVote` (migration `20261118150000`; voto único por pessoa, idempotente e seguro sob concorrência). Sugestão nasce `PENDING` (só o autor vê), limite de 5 por dia; Master modera na nova aba **Crescimento**; `LAUNCHED` cria **uma** novidade via `createAnnouncement`. `/flow/ideias`. 3 integração | — | Não visto no navegador |
| 2026-11-12 | 021.6 | Indicações e afiliados. `SaasReferralCode`/`SaasReferralAttribution` (migration `20261118160000`). Código de 8 caracteres por organização (criado na 1ª consulta, único sob concorrência); `?ref=` no `/cadastro` vira atribuição na transação do cadastro (código inválido é ignorado). Rotina horária `saas-indicacao-processar`: ao pagar a **primeira cobrança**, converte uma vez; indicação recompensa o indicador com 2 assentos por 12 meses via `adminGrantAddon` (chave `referral:<id>`); afiliado recebe **comissão registrada a pagar** (pontos-base). `/flow/indicacoes` e bloco na aba Crescimento. 3 unitários + 4 integração (livro financeiro por injeção; concessão por mock) | — | **Pagamento real de comissão fica de fora** (decisão do plano). Estorno depois da conversão não desfaz a recompensa. Não visto no navegador |
| 2026-11-12 | 021.7 | Chat por polling (5 s no cliente, 10 s na lista da equipe; aba escondida não consulta). `SaasChatThread`/`SaasChatMessage` (migration `20261118170000`): uma conversa por organização da SESSÃO, idempotência por chave, não lidas nas duas pontas, limite de 30 mensagens/hora por pessoa, texto puro. `ChatBox` compartilhado por `/flow/chat` e pela aba Suporte. 5 integração | — | **Desvio do plano, por evidência:** o inbox é preso a WhatsApp/Telegram (`Record` exaustivo de provedor no registry, ingestão por canal, aba fixa no `AtendimentoView`); abrir um terceiro canal tocaria esses fluxos sem relação. Por isso duas tabelas próprias, atendidas na aba Suporte. Cursor por `createdAt`; mensagens no mesmo milissegundo podem exigir recarregar. Não visto no navegador |
