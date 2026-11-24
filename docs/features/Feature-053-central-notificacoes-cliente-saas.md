# Feature-053 — Central de notificações do cliente SaaS (Flow e LegisPro)

| Campo        | Valor |
| ------------ | ----- |
| Status       | Mesclada na main (#613 e #614, 2026-11-24); telas conferidas pelo dono; deploy e migrations na VPS por conta dele |
| Área         | Back_end + Front_End + database + legispro |
| Branch       | `feat/feature-053-notificacoes-cliente` (LeadForge) e `feat/feature-053-sino` (legispro) |
| Criado em    | 2026-11-24 |
| Responsável  | dono (pedido) / Claude (execução) |
| Relacionados | Feature-035 (notificações SaaS da agência), 019.6/020.5/038.4/039 (anúncios e novidades), Bug-033 (ponte de comunicação), 052 |

## 1. Objetivo

O cliente do Flow e do LegisPro passa a ter um sino com contador e uma central
de notificações (sistema, financeiro, suporte, atualizações, promoções,
fidelidade, onboarding), com lida, ler todas, arquivar, filtros e preferências.
A LeadForge publica comunicados e avisos de manutenção com público, agenda,
prioridade e validade.

## 2. Escopo

- **Entra:** modelo de notificação por organização; estado por pessoa;
  preferências; serviço idempotente de emissão; comunicados administrativos
  (aba Comunicação › Comunicados); sino e página no Flow; sino no LegisPro
  pela ponte; Experiência do Cliente › Notificações (categorias e números).
- **Fica de fora:** envio por e-mail, WhatsApp ou Telegram ao cliente (exige
  autorização específica do dono); push do navegador; migração das notificações
  da agência (`Notification` continua como está); substituir o `NovidadesBell`
  do LegisPro (avaliar depois de ver a central em uso).

## 3. Fluxo atual

- Agência: `createNotificationsIdempotent` (`lib/notificacoes/repository.ts:102`)
  → `Notification` (schema L494, FK para `User`) → `NotificationBell.tsx` com
  sondagem. `notifySaasEvent` (`saas-notifications/notify.ts:73`) avisa donos e
  Masters, **nunca o cliente** (`:6-8`).
- Cliente: só novidades e anúncios (`SaasAnnouncement`, público por produto e
  pacote, não por organização). Flow conta novidades não lidas
  (`FlowShell.tsx:86`); LegisPro tem `NovidadesBell` e `ReminderBell`
  (`legispro/src/components/painel/PanelShell.tsx:206`).

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Gravar sem duplicar | `dedupKey` único em `Notification` | Mesmo padrão na tabela nova |
| Preferências por categoria | `NOTIFICATION_CATEGORIES`, `filterUsersWithNotificationEnabled` | Mesmo formato (só a exceção ao padrão é gravada) |
| Link e gravidade | `saasNotification.ts` (só caminho interno) | Estender para lista de caminhos por produto |
| Público e janela | `isEligible`/`selectNews` (`saas-announcements/select.ts`) | Usar a regra de produto, pacote e janela para comunicados |
| Sondagem do sino | `NotificationBell.tsx` (aba escondida não consulta) | Mesmo padrão no Flow e no LegisPro |
| Ponte | `read-route.ts` (`withLegisproOrganization`, 60/min) | Usar; acrescentar POST de estado |
| Trilha | `logCommercialEvent`, `SaasAdminAction` | Usar para comunicado publicado |
| **`Notification` como tabela** | Exige `userId` com FK para `User` da LeadForge | **Não serve**: usuários do LegisPro moram em outro banco |

## 5. Arquitetura escolhida

- **`lib/saas-client-notifications/`** (`types.ts`, `validation.ts`,
  `repository.ts`, `notify.ts`, `broadcast.ts`).
- **Tabelas novas:**
  - `SaasClientNotification`: `organizationId`, `productKey`, `category`
    (enum das 7), `critical`, `priority`, `title`/`body` (texto puro),
    `href?` (caminho interno), `startsAt`, `expiresAt?`, `source`
    (`system`/`broadcast`), `dedupKey` único, `createdAt`.
  - `SaasClientNotificationState`: notificação × `subjectKey`
    (`lf:<userId>` | `lp:<legisproUserId>`), `readAt`, `archivedAt`.
  - `SaasClientNotificationPreference`: `organizationId` × `subjectKey` ×
    `category` → `enabled`.
  - `SaasBroadcast`: comunicado administrativo (tipo aviso/manutenção/novidade,
    categoria, `products[]`, `packages[]`, `organizationIds[]`, janela,
    prioridade, `critical`, estado rascunho/agendado/publicado/encerrado).
- **Emissão:** `notifyOrganization(db, input)` nunca lança; outras features
  (052, 056, 057) chamam só esta função.
- **Job novo** `saas-comunicados` (a cada 15 min) materializa comunicados
  publicados por organização elegível (`broadcast:<id>:<org>`).
- **Rotas:** Nest `api/painel/saas/comunicados` (Master). Next
  `api/flow/notificacoes` (listar, contar, ler, ler todas, arquivar,
  preferências) e `api/platform/legispro/notificacoes` (o mesmo pela ponte,
  com o id do usuário do LegisPro conferido como membro do escritório pelo
  lado do LegisPro e repassado no corpo assinado pelo segredo).
- **Alternativas descartadas:** gravar em `Notification` para o Flow e em
  outra tabela para o LegisPro (dois mecanismos); fan-out por usuário (o
  LegisPro não tem usuários na LeadForge).

## 6. Regras de negócio

- Categorias Sistema e Financeiro e todo aviso `critical` ignoram a preferência.
- Promoções é desligada por padrão (opt-in); as demais ligadas.
- Notificação vencida (`expiresAt`) some da lista e do contador; não é apagada.
- Texto sem dado pessoal, token ou valor sensível; URL sem parâmetro pessoal.

## 7. Dados e migrations

Uma migration aditiva com quatro tabelas e o enum de categoria. `Notification`
e `SaasAnnouncement` intactos.

## 8. Segurança

Organização sempre da sessão (`withTenantScope`) ou do slug da ponte; estado
só do próprio `subjectKey`; testes A×B e IDOR (ler/arquivar notificação de
outra organização = 404). Comunicado só Master com 2FA e trilha. `href` de
lista permitida, conferido no servidor e na tela. Limite da ponte já existente.

## 8.1 UX/UI e performance

Sino com contador (máx. "9+"), lista com filtros por categoria, estados vazio,
carregando e erro; ações por teclado; ponto de prioridade com texto
alternativo. Índices em (`organizationId`, `startsAt`) e (`subjectKey`,
`readAt`). Contagem barata para a sondagem.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| --- | --- | --- | --- | --- |
| 053.1 | Modelo, `notifyOrganization`, preferências | `lib/saas-client-notifications/*`, migration | Médio | Repetir não duplica; preferência respeitada exceto crítica |
| 053.2 | Comunicados + job + tela Comunicação › Comunicados | `broadcast.ts`, controller Nest, `cron.controller.ts`, `jobs.ts`, `comunicacao/*` | Médio | Público e janela certos; expira; agendado só aparece na hora |
| 053.3 | Sino e central no Flow | `FlowShell.tsx`, `/flow/notificacoes`, `api/flow/notificacoes` | Médio | Lida, ler todas, arquivar, filtros; A×B |
| 053.4 | Sino no LegisPro | `api/platform/legispro/notificacoes`; legispro `PanelShell.tsx` | Médio | Mesmo comportamento; slug de outra organização recusado |

## 10. Validação

Unitários: preferência efetiva, elegibilidade de comunicado, validação de
`href`. Integração: dedup, A×B, IDOR, job idempotente. Componente do sino.
Navegador nos dois produtos.

## 11. Riscos e pontos em aberto

- Convivência com o `NovidadesBell` do LegisPro (dois sinos) até o dono
  decidir unificar.
- E-mail ao cliente por categoria fica para decisão posterior do dono.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-24 | Plano | Auditoria e plano | — | Aguarda aprovação |
| 2026-11-24 | 053.1 | `lib/saas-client-notifications/` (`types.ts` com categorias e regra pura `isDeliverable`; `validation.ts` com texto puro e link só do próprio produto; `notify.ts` `notifyOrganization` idempotente que nunca lança; `repository.ts` listar, contar, ler, ler todas, arquivar e preferências, tudo preso à organização e com estado por pessoa). Migration `20261212120000_client_notifications_053` (3 tabelas + enum, `down.sql`, aplicada só no `leadforge_test`, diff vazio) | — | 16 testes (regra pura + integração: dedup, A×B, 404 de id alheio, estado por pessoa, validade, preferência, crítica). Sem rota e sem tela ainda (053.2 a 053.4). Contador capado em 99 e janela de 100 candidatas por consulta. Índice único da preferência renomeado à mão (limite de 63 caracteres do Postgres) |
| 2026-11-24 | 053.2 | `SaasBroadcast` (migration `20261212130000_broadcast_053` + `down.sql`, só no `leadforge_test`); `saas-client-notifications/broadcast.ts` (validação, estado derivado das datas, publicar, cancelar, excluir, `materializeBroadcasts`); Nest `api/painel/saas/comunicados` (Master, trilha `saas.broadcast_changed`); job `saas-comunicados` (15 min, `jobs.ts` + `cron.controller.ts` + contrato do cron); tela Comunicação › Comunicados (aba nova ao lado de Novidades) | — | 6 testes de integração (público por produto e organização, pacote, agendado, vencido, cancelar, só rascunho edita) e 3 de componente. Chave `broadcast:<id>:<org>:<produto>` (inclui o produto, pois uma organização pode ter os dois). Cancelar dá validade agora às notificações já entregues. Falha de pacote de UMA organização não derruba o job. Tela vista só em teste de componente, **não no navegador**. Edição de rascunho existe na API, mas a tela ainda só cria, publica, cancela e exclui |
| 2026-11-24 | 053.3 | Rotas `api/flow/notificacoes` (listar com filtros, `contagem`, `[id]` ler/arquivar, `ler-todas`, `preferencias`), todas por `withTenantScope`, com organização e pessoa tiradas da SESSÃO (`context.ts`); as 5 entram em `rotas-tenant-scoped.txt` e na lista aprovada de `tenant-scope.arch.test.ts`. Sino no cabeçalho do `FlowShell` (contagem a cada 60 s, aba escondida não consulta, "9+") e página `/flow/notificacoes` (filtro por categoria, arquivadas, ler, ler todas, arquivar, preferências com Sistema e Financeiro travadas) | — | 6 testes de componente; isolamento A×B e 404 de id alheio já cobertos na 053.1 (repositório). Sem teste de rota HTTP (o repositório do Flow não tem esse padrão). Tela vista só em teste de componente, **não no navegador** |
| 2026-11-24 | 053.4 | LeadForge: rota de máquina `api/platform/legispro/notificacoes` (GET lista, contagem e preferências; POST ler, arquivar, ler todas e preferência), pela casca `legisproReadRoute`/`legisproWriteRoute` (segredo, slug `org-<id>`, 60/min); o sujeito só vale se for `lp:<id>`. LegisPro (branch `feat/feature-053-sino`, commit à parte): `notificacoes-route.ts` (só ADMIN; sujeito `lp:<id>` da SESSÃO), `api/painel/notificacoes`, sino no `PanelShell` (ao lado do `NovidadesBell`) e página `/painel/notificacoes` | — | 4 testes de integração da ponte (A×B, 404 de id alheio, sujeito `lf:` ou ausente = 400, obrigatória não desliga) e 5 no LegisPro. Decisão: só ADMIN do escritório vê o sino (igual às demais rotas da ponte), pois a categoria Financeiro pode trazer cobrança; abrir a membros comuns fica para o dono decidir. Sem navegador. Publicar o LegisPro ANTES da LeadForge não é necessário aqui (a LeadForge só passa a ter a rota); o sino do LegisPro fica oculto enquanto a rota não existir |
| 2026-11-24 | 053 (fecho) | Aba Experiência › Notificações: `GET api/painel/saas/comunicados/resumo` (Master) com `summary.ts` (por categoria, últimos 30 dias: emitidas, leituras, arquivadas, leituras por aviso; só contagem, sem texto nem pessoa) e a tela `SaasNotificacoesResumo` | — | 1 teste de integração. Não é porcentagem porque várias pessoas leem o mesmo aviso. Pendente: ver as telas no navegador (Flow, LegisPro, Comunicados, Experiência) e o `make check` final |
| 2026-11-24 | 053 (decisão do dono) | Sino do LegisPro só com `FINANCIAL` e `SYSTEM` (cobrança e hierarquia administrativa): `LEGISPRO_CATEGORIES` em `types.ts`, parâmetro `allowed` no repositório (lista, contagem, ler todas, preferências) e a ponte o aplica; categoria fora do escopo = vazia ou 400. Flow fica desativado: sem trabalho novo nele (as telas das Features 052/053 no Flow ficam inertes). Aviso de processo ao advogado responsável fica FORA desta central: é do LegisPro (`EntityReminder`), lacuna registrada na Feature-058 | — | Testes da ponte atualizados (escopo, preferências obrigatórias). LegisPro `42b34ac` |
