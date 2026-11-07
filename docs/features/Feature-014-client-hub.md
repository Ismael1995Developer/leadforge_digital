# Feature-014 — Client Hub

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução (014.1 a 014.3 no código; sem commit e sem publicação)    |
| Área         | Back_end + Front_End + database                                       |
| Branch       | `feat/feature-013-cadastro-free` (a branch `feat/feature-014-client-hub` continua pendente) |
| Criado em    | 2026-11-05                                                            |
| Responsável  | proprietário / agente                                                 |
| Relacionados | Feature-013, `docs/planning/saas-ecosystem/08-client-hub.md`          |

## 1. Objetivo

O titular de uma organização SaaS, depois de aceitar um convite, vê os
projetos do cliente da agência ligado a essa organização e decide a entrega
visível. Conta sem vínculo continua com a lista vazia. O Master não aprova
no lugar do cliente.

## 2. Escopo

- **Entra:** convite de uso único, vínculo aceito, leitura autorizada,
  decisão da entrega e a página `/hub`.
- **Fica de fora:** acesso assistido do Master (D24), cadastro público,
  preço, fatura, trial de 7 dias, ERP Jurídico e publicação de plano.

## 3. Fluxo atual

A consulta C4.1 (`listClientHubProjects`) continua recebendo tenant, espaço
e `clientId` do chamador de teste. A página e as rotas novas não chamam essa
função com id vindo do browser: resolvem a organização pela chave de
provisão do usuário logado e o cliente pelo vínculo aceito.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Projeto e etapa | `ProjectPlan`, `currentStage` | Usar, via a consulta C4.1 |
| Entrega visível | `ticketPortalVisible` | Só essa entrega aceita decisão |
| Sessão | NextAuth já usado no cadastro | Reusar. Sem sessão nova e sem mexer no login |
| Perfil interno | `User.role = admin` lido no banco | Cria e revoga convite |
| Master | `isMasterAdmin` no banco | Bloqueia aceite e decisão |
| Lock do projeto | `pg_advisory_xact_lock` com a mesma chave do planejamento | Usar na decisão, sem importar o módulo que puxa o Next |
| Tela | `Card`, `Badge`, `Button`, `Skeleton`, `ProgressBar` | Usar em `/hub` |

O token de e-mail do planejamento não autentica o Hub.

## 5. Arquitetura escolhida

- Regra em `Back_end/src/lib/client-hub/`. Rotas em `Front_End/src/app/api/hub/`. Página em `Front_End/src/app/hub/`, fora de `/dashboard`.
- O par organização–cliente é escolhido pelo admin, pelos ids. E-mail e nome não vinculam.
- O token do convite é de uso único, expira em 72 horas e só o hash fica no banco.
- A decisão grava autor, data e `planningRevision`. Não altera o projeto nem a revisão.
- Descartado: mudar o JWT, criar outro cookie de sessão ou ligar `SAAS_PUBLIC_SIGNUP`.

## 6. Regras de negócio

Sem vínculo aceito, a lista volta vazia com o texto de que serviço da agência
não faz parte do Free nem dos 90 dias. Com vínculo, a lista é a da C4.1.
Aprovar ou pedir ajuste exige entrega marcada como visível. Pedido de ajuste
sem comentário recusa. A mesma revisão não aceita duas decisões. Outra
organização recebe 404 nessa entrega. O Master recebe 403.

## 7. Dados e migrations

Migration aditiva `20261105200000_client_hub_link`: `ClientHubInvite`,
`ClientHubLink`, `ClientHubAudit`, `ClientHubDecision`. Índices únicos de
convite em aberto e de uma decisão por projeto e revisão. Aplicada em
`leadforge_test`. Reversão no comentário do SQL: dropar as quatro tabelas
nessa ordem inversa. `Tenant`, `Invoice` e `Payment` não mudam.

## 8. Segurança

Rotas de convite: `requireAdmin` e, de novo, papel admin ativo no banco.
Aceite, leitura e decisão: `requireSessionAuth`. Organização e cliente saem
do vínculo, não do JSON. Corpo estrito recusa e-mail, prazo, versão e ids
extras. Token só no hash. Auditoria de criação, aceite e revogação. Sem
acesso assistido.

## 8.1 UX/UI e performance

`/hub` tem resumo, projetos, etapa, prazo, barra de andamento, aprovar e
pedir ajuste. Estados de vazio, erro com “Tentar de novo”, carregamento e
convite. Foco visível nos controles. Largura máxima com `px-4` e sem rolagem
horizontal forçada. A consulta usa os índices de cliente, tenant e espaço.

## 9. Etapas de entrega

| Etapa | Objetivo | Critério de aceite |
| ----- | -------- | ------------------ |
| 014.1 | Consulta interna | Isolamento e ausência de campo financeiro |
| 014.2 | Convite, vínculo e decisão | Convite vencido, usado, revogado e de outra organização; Master bloqueado; decisão concorrente |
| 014.3 | Página `/hub` | Estados no teste do componente. Navegador real desta sessão não abriu localhost |

## 10. Validação

Testes focados em `leadforge_test` e o teste de componente do painel. O gate
completo desta auditoria parou no typecheck por pastas locais fora do Hub.
O Chromium, no build de produção, abriu `/hub` sem sessão em 1280 px e 360 px
e caiu em `/login`, sem o conteúdo do Hub e sem rolagem horizontal. A tela
autenticada não foi aberta.

## 11. Riscos e pontos em aberto

A branch própria da 014 não foi criada. A decisão não sobe `planningRevision`;
uma nova rodada depende de a agência revisar o planejamento. D24 continua
pendente. O convite é entregue na resposta da API interna, sem e-mail.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-05 | 014.1 | Consulta por clientId de teste | — | Sem rota. |
| 2026-11-05 | 014.2 e 014.3 | Convite, decisão e página `/hub` | — | Migration só em `leadforge_test`. Sem commit. |
| 2026-11-05 | Auditoria | Bug-015 e Bug-016 | — | Segundo vínculo recusado. Revisão atual volta a ser decidível. Cancelado sai da lista. |
| 2026-11-05 | Homologação | Chromium autenticado, 1280 e 360 px | — | Convite pela rota real com sessão de admin, aceite, ajuste com comentário e aprovação; sem campo financeiro na tela nem na API. Bug-018 corrigido (tela não atualizava após aceite e decisão). Projeto sem entrega publicada aparece com o selo, sem decisão. |
| 2026-11-06 | Fechamento | Contraste AA e reteste | — | Aprovar e Aceitar convite com a variante `primaryContrast` (6,8:1); cabeçalho com o `--muted-foreground` novo. Axe sem violação no `/hub`. O nome do projeto já vai ao cliente nos e-mails do planejamento; listar projeto ainda sem e-mail fica para decisão de produto. |
