# Auditoria multi-tenant — Tickets (2026-09-21)

> **ESCOPO CONGELADO (2026-09-21).** O proprietário decidiu manter os Tickets MyFamily como
> **single-tenant, dono `leadforge`**, e adiar o multi-tenant completo. Este documento é o
> **insumo do projeto futuro** — o plano E2–E10 e os testes de isolamento **não devem ser
> executados nesta fase**. O que foi aplicado agora, com o mínimo necessário para o escopo
> single-tenant, está em `docs/architecture.md` ("Escopo multi-tenant desta fase") e o backlog em
> `docs/PLANO-EVOLUCAO-SAAS.md`. Os achados F1, F4, F5 e F11 foram tratados nesse escopo.

**Somente leitura.** Nenhum código, banco, VPS, cron ou credencial foi
alterado. Base: branch `feat/myfamily-project-ticket-workflow` em `f21e944`,
com as alterações locais ainda sem commit (incluindo a trava de SMTP).

Reaproveita de `docs/inventario-tenant-fixo-2026-09-16.md` o diagnóstico do
`getCurrentTenantId()` (fallback silencioso) e o padrão de duas portas
(Financeiro/Precifica). Aquele inventário não cobria Tickets.

## Veredito

**O módulo não está pronto para a 2C.** Hoje há um único tenant real
(`leadforge`), e por isso os defeitos abaixo estão **latentes**. No momento em
que existir um segundo tenant com usuários, um admin desse tenant lê, edita,
exclui e faz a triagem financeira dos chamados do MyFamily, com os dados
pessoais dos solicitantes e os anexos.

A causa é uma só, espalhada: **o módulo usa três fontes de tenant diferentes**
e nenhuma delas é conferida contra o chamado.

| Fonte | Onde |
| --- | --- |
| Constante `"leadforge"` | `Back_end/src/lib/tickets/repository.ts:89` — todo o repositório |
| Tenant de origem da sessão (`getCurrentTenantId`) | `Back_end/src/lib/tickets/project-link-repository.ts:59,133`; trilha (`Back_end/src/lib/comercial/eventos.ts:196`); relatórios |
| Tenant-alvo do admin (`requireTenantAdmin`, segue o cookie do Master) | Configurações: `Front_End/src/app/api/painel/tickets/aprovadores/route.ts:60,78`, `avisos/route.ts:44,57`; Precifica (`Back_end/src/lib/precifica/tenant.ts:44-48`) |

## Falhas comprovadas

Severidade pelo impacto quando houver um segundo tenant.

### F1 — Crítica: qualquer tenant alcança os chamados do MyFamily (IDOR entre tenants)

- As rotas do painel checam só a sessão. `requireAuth()` e `requireAdmin()` não
  olham tenant (`Back_end/src/lib/auth-guard.ts:21-33`).
- O espaço vem de `getActiveSpaceId()`, que libera **todos** os espaços para
  `role: "admin"` ou sessão sem `role` (`Back_end/src/lib/spaces/server.ts:29`).
- O repositório filtra `tenantId: "leadforge"` fixo em listagem (`:962-967`),
  detalhe (`:1023-1027`), anexo (`:1003-1017`), edição (`:1120-1127`),
  exclusão (`:1146-1150`), estatísticas (`:1159-1163`), tarefa (`:437`) e
  triagem (`:637-641`).
- Rotas afetadas: `painel/tickets/route.ts:17`; `[id]/route.ts:24,36,55`
  (GET/PATCH/DELETE); `anexos/[attachmentId]/download/route.ts:36`;
  `triagem/route.ts:61,87`; `tarefa/route.ts:21`; `vinculo-projeto/route.ts:29`;
  `projetos-elegiveis/route.ts:25`; `reenviar-abertura/route.ts:30`.

**Cenário:** admin do tenant B, com o cookie `lf_space=myfamily`, chama
`GET /api/painel/tickets` e recebe nome, e-mail, telefone e endereço dos
solicitantes do LeadForge. Com os ids, baixa os anexos e faz `POST .../triagem`:
decide cobrança e dispara o e-mail de aprovação ao aprovador do LeadForge.

### F2 — Alta: a triagem financeira mistura tenants na mesma decisão

Dentro de `triageTicket` (`Back_end/src/lib/tickets/repository.ts:628`):

| Dado | Tenant usado | Linha |
| --- | --- | --- |
| Chamado e soma da exposição em aberto | constante | `:640`, `:506` |
| Limite de exposição e SLA (`getPricingSettings(space)`) | sessão/admin (`precifica/tenant.ts:44-48`) | `:634`, `:694` |
| Taxa/hora (`resolveBillableRate`) | constante do Financeiro de horas (`Back_end/src/lib/jornada/finance/repository.ts:51,256`) | `:678` |
| Configuração do aprovador | constante | `:708` |
| Configuração do aprovador **gravada** pelas Configurações | tenant-alvo do admin | `aprovadores/route.ts:78` |

**Cenário:** um Master administrando o tenant B pelo cookie faz a triagem de um
chamado: o limite aplicado é o de B, sobre a exposição do LeadForge. E um dono
de tenant que salva aprovadores em Configurações grava num tenant que a
triagem nunca lê.

### F3 — Alta: o advisory lock de exposição depende de quem chama

- A triagem trava `ticket-exposure:leadforge:<space>` (`repository.ts:637`).
- A decisão de vínculo com projeto trava `ticket-exposure:<tenant da sessão>:<space>`
  (`project-link-repository.ts:133,142`).

O comentário do próprio código diz que esses dois locks precisam ser o MESMO
para a triagem e o vínculo se serializarem. Quando o tenant da sessão não for
`leadforge`, eles deixam de ser: triagem e vínculo concorrentes podem emitir um
pedido de aprovação para um chamado que acabou de virar gratuito. A lista de
projetos elegíveis também diverge: o painel usa a sessão (`:59`), o portal usa
a constante (`repository.ts:199`).

### F4 — Média: a trilha grava o chamado no tenant de quem estava logado

`logTicketEvent` (`repository.ts:944-959`) não repassa o tenant do chamado, e
`logCommercialEvent` cai em `getCurrentTenantId()` (`eventos.ts:196`). Sem
sessão (portal, link de aprovação, cron), cai no tenant padrão. No painel, cai
no tenant de origem do usuário. Afeta as 7 chamadas:
`chamados/route.ts:187`, `chamados/aprovacao/route.ts:94`,
`triagem/route.ts:102,121`, `vinculo-projeto/route.ts:56,85` e
`escalation.ts:282`.

### F5 — Média: o portal público não tem origem de tenant

- `/abrir-chamado/[space]` e `POST /api/chamados` identificam só o **espaço**.
  O tenant é a constante (`repository.ts:199,243,277-296`), e a logo vem de
  outra constante (`Back_end/src/lib/marca/repository.ts:4,9`).
- O SLA da triagem, gravado na abertura, vem de `getPricingSettings(input.space)`
  (`repository.ts:252`). Essa função resolve o tenant **pela sessão do
  visitante**, se ele estiver logado (`precifica/tenant.ts:45-47`).

**Cenário:** um usuário do tenant B, logado, abre um chamado no portal do
MyFamily: a OS nasce no LeadForge com o prazo de triagem calculado pelas regras
de B.

### F6 — Média: usuário criado pelo painel nunca ganha vínculo com tenant

- `createUser` (`Back_end/src/lib/usuarios/repository.ts:62-85`) não cria
  `TenantMembership`. Só existe vínculo para quem já estava cadastrado na
  migration de 2026-07-29.
- Quem não tem vínculo recebe o tenant padrão no JWT (`Front_End/src/auth.ts:226-228`).
- `resolveTicketTeam` exige vínculo ativo (`Back_end/src/lib/tickets/notifications.ts:154`),
  então **hoje** esses usuários, admins incluídos, nunca recebem notificação de
  chamado no sino. Isso é um defeito funcional silencioso.
- Também bloqueia a 2C: exigir vínculo nas rotas de Tickets trancaria essas
  pessoas do lado de fora.

### F7 — Média: o canal de e-mail das notificações está preso ao tenant padrão

`findEligibleNotificationsForChannel` filtra por constante
(`Back_end/src/lib/notificacoes/repository.ts:37,266`), e a preferência de envio é lida
no tenant padrão (`Back_end/src/lib/notificacoes/emailDispatch.ts:43,91`). As
notificações de chamado de outro tenant nunca saem por e-mail. A falha é
segura (nada vaza), mas o canal deixa de funcionar para esse tenant.

### F8 — Baixa: permissão por espaço e papel de admin são globais ao usuário

- `User.spaces` (`Back_end/database/schema.prisma:19`) e `UserSpaceRole` (`:116`) não têm
  `tenantId`. `User.role` também é global: `requireAdmin` (`auth-guard.ts:31`) e
  `resolveTicketTeam` (`notifications.ts:153`).
- Colaborador sem nenhum espaço cai no espaço padrão (`spaces/server.ts:32`).

Quem é admin em um tenant é admin em todos os tenants em que tem vínculo. Não
bloqueia a 2C se cada usuário pertencer a um único tenant, mas precisa estar
declarado.

### F9 — Baixa: anexos sem tenant no caminho nem na linha

Os arquivos vão para `tickets/<space>/` (`repository.ts:266`), e
`TicketAttachment` (`schema.prisma:3266`) não tem `tenantId`. Não vaza (o
download passa pelo chamado), mas retenção, exportação e exclusão por tenant
não são possíveis pelo caminho.

### F10 — Baixa: o protocolo só é único dentro do tenant

`@@unique([tenantId, protocol])`: `OS-2026-000001` pode existir em dois
tenants. Toda busca futura por protocolo precisa filtrar tenant. Hoje a busca
do painel nem inclui `protocol` (`repository.ts:974-979`), só o código interno.

### Observações (não bloqueiam a 2C)

- **Excluir e editar chamado** estão liberados a qualquer autenticado com o
  espaço (`[id]/route.ts:36,55`), e o botão não depende de admin
  (`Front_End/src/components/panel/tickets/TicketDetailModal.tsx:436-444`). É coerente
  entre tela e API; confirmar se é a regra de produto desejada.
- `Front_End/src/auth.ts:227`: com `DEFAULT_TENANT_ID` definido e **vazio**, o JWT recebe
  `tenantId: ""` (o `??` não trata string vazia).
- `@default("leadforge")` no `tenantId` de `Ticket` (`schema.prisma:3043`),
  `TicketApproverConfig` (`:3299`), `TicketNotificationConfig` (`:3443`),
  `SpaceBrand` (`:3026`), `Notification` (`:354`), `Task` (`:791`),
  `CommercialFlowEvent` (`:2131`) e `PricingSettings` (`:4716`): um tenant
  esquecido no código vira `leadforge` em silêncio, no banco.

## O que já está certo (reutilizar, não refazer)

- **Link de aprovação:** o tenant vem do token → chamado
  (`repository.ts:874-884`, `:925-942`).
- **Cron de escalonamento:** o tenant é o de cada linha (`escalation.ts:184,272`);
  só a trilha herda F4.
- **Aviso de abertura:** o tenant é o do chamado, o lock de reenvio é por tenant
  (`opening-email.ts:416-418,324`), e os destinatários fecham para outro tenant
  (`notification-config.ts:120-135`).
- **Sino:** `resolveNotificationTenantId` prova o vínculo e tem uma exceção de
  legado estreita (`Back_end/src/lib/notificacoes/tenant.ts:31-49`); a criação exige
  `tenantId` (`notificacoes/repository.ts:114-117`).
- **Configurações:** `requireTenantAdmin` nas rotas de aprovadores e avisos.
- **Corpo público:** `publicTicketSchema` descarta chave desconhecida
  (`validation.ts:40`), então não há injeção de `tenantId` pelo formulário.
- **Badge da Task:** `attachTicketCodes` já recebe o tenant
  (`Back_end/src/lib/tarefas/repository.ts:186-196`).

## Origem correta do tenant, por fluxo

| Fluxo | Origem correta | Hoje |
| --- | --- | --- |
| Portal público: página, `POST /api/chamados`, `GET /api/chamados/projetos`, logo | **Dono do portal**, resolvido no servidor a partir do espaço do portal por uma porta nomeada. Nunca o corpo, a sessão do visitante, cookie ou `getCurrentTenantId()`. MyFamily → `leadforge`, o dono de todos os dados existentes. Espaço sem dono configurado = recusa. | constante |
| Painel: lista, detalhe, edição, exclusão, anexo, tarefa, triagem, vínculo, reenvio, relatório | Tenant do acesso (`getAdminAccess()`: o próprio tenant; o Master só no alvo que escolheu, já validado) **mais** prova de vínculo para quem não é Master (a regra de `resolveNotificationTenantId`). Espaço de `getActiveSpaceId()`. | constante / sessão |
| Tudo que depende de um chamado já localizado: preço, limite, taxa, configuração do aprovador, soma de exposição, locks, trilha, anexo, e-mail | **`ticket.tenantId`** | misto |
| Configurações (aprovadores, avisos) | `requireTenantAdmin` | ✅ |
| Link de aprovação | token → `ticket.tenantId` | ✅ |
| Cron de escalonamento | `ticket.tenantId` por linha | ✅ (menos a trilha) |
| Sino | `resolveNotificationTenantId` | ✅ |
| E-mail das notificações | `notification.tenantId` por linha | constante |

**Por que o portal não usa `getDefaultTenantId()`:** essa função lê
`DEFAULT_TENANT_ID` do ambiente. Se a VPS definir outro valor, a OS nova nasce
fora do tenant dos chamados existentes, e o painel deixa de mostrá-la. O dono do
portal precisa ser uma decisão explícita, no mesmo lugar que já configura o
portal por espaço (`TICKET_FORMS`, que já guarda prefixo e e-mails de aviso), e
precisa ser conferido como tenant ativo no momento da requisição.

## Arquitetura mínima

Nenhuma tabela nova. Estender o que existe:

1. **`TicketFormConfig.ownerTenantId`** em `Back_end/src/lib/tickets/form-config.ts`
   (`myfamily: "leadforge"`; espaços desabilitados sem dono).
2. **`Back_end/src/lib/tickets/tenant.ts`**, com duas portas nomeadas, como
   `precifica/tenant.ts` e `notificacoes/tenant.ts`. Busca feita: não existe
   resolvedor de tenant de Tickets.
   - `ticketPortalTenantId(space)`: dono configurado e tenant ativo; senão
     `NotFoundError`.
   - `resolveTicketsPanelScope(user)`: `{ tenantId, space }`. O tenant sai de
     `getAdminAccess()`; para quem não é Master, com prova de vínculo.
   - A regra de legado de `resolveNotificationTenantId` **sai** de
     `notificacoes/tenant.ts` para `Back_end/src/lib/tenant/` (por exemplo,
     `resolveMemberTenantId`) e as duas portas passam a usá-la. Uma regra só,
     sem cópia.
3. **Repositório sem constante:** toda função exportada recebe o escopo
   explícito, e tudo o que vem depois da localização usa `ticket.tenantId`.
   `getPricingSettings` já aceita `tenantOverride`. `resolveBillableRate`,
   `openTicketExposureCents`, `listTicketPortalProjectsForSpace` e
   `getSpaceLogo` ganham o parâmetro `tenantId`.
4. **`project-link-repository.ts`:** mesmo escopo, e a mesma chave de lock que
   a triagem.
5. **`logTicketEvent`:** `tenantId` obrigatório (`logCommercialEvent` já o
   aceita).
6. **Canal de e-mail das notificações:** escopo pelo tenant da própria
   notificação.
7. **`createUser`:** cria o vínculo no tenant de quem cria, na mesma transação.

## Plano em etapas

Cada etapa é uma mudança revisável, validada pela política
(`docs/politica-de-validacao.md`): testes focados na etapa, validação
intermediária quando tocar autenticação, contrato ou Prisma, e o gate uma vez
só, no fim. Todas para Sonnet, exceto a E6: triagem financeira com lock é
"regra financeira + concorrência", que o `AGENTS.md` destina ao Opus.

| # | Etapa | Modelo | Arquivos principais | Validação |
| --- | --- | --- | --- | --- |
| E0 | Pré-checagem em produção, **feita pelo operador** (somente leitura): chamados, configurações, `PricingSettings`, `SpaceBrand` e notificações `ticket.*` por `tenantId`; usuários ativos sem vínculo; `DEFAULT_TENANT_ID` na VPS | — | — | resultado registrado |
| E1 | Vínculo de usuário: `createUser` cria `TenantMembership`; backfill (M1) dos usuários sem vínculo | Sonnet | `usuarios/repository.ts`, migration | intermediária (autenticação) |
| E2 | Portas de tenant: `lib/tickets/tenant.ts` + mover a regra de legado para `lib/tenant` | Sonnet | `tickets/tenant.ts`, `notificacoes/tenant.ts`, `lib/tenant/*` | intermediária |
| E3 | Portal público: `ownerTenantId`; `createTicket`, projetos do portal, logo e SLA pelo dono do portal | Sonnet | `form-config.ts`, `repository.ts` (criação), `chamados/route.ts`, `chamados/projetos/route.ts`, `abrir-chamado/[space]/page.tsx`, `marca/repository.ts` | intermediária + E2E `ticket-portal` |
| E4 | Painel, leitura: listagem, detalhe, estatísticas, anexo e relatório pelo escopo | Sonnet | `repository.ts`, rotas GET, `relatorios/context.ts` | intermediária |
| E5 | Painel, escrita: edição, exclusão, tarefa e reenvio pelo escopo | Sonnet | `repository.ts`, `[id]`, `tarefa`, `reenviar-abertura` | intermediária |
| E6 | Triagem e vínculo: dependentes por `ticket.tenantId`; a mesma chave de lock | **Opus** | `repository.ts` (triagem), `project-link-repository.ts`, `jornada/finance/repository.ts` (`resolveBillableRate`) | intermediária |
| E7 | Trilha e canal de e-mail das notificações por tenant | Sonnet | `repository.ts` (`logTicketEvent`) e as 7 chamadas; `notificacoes/repository.ts`, `emailDispatch.ts` | focada |
| E8 | Trava de regressão: teste que falha se `const TENANT_ID` ou `getCurrentTenantId` voltar a `lib/tickets` (modelo: `precifica/escopo.integration.test.ts:97`) | Sonnet | teste novo | focada |
| E9 | (depois da E8) M2: tirar o `@default("leadforge")` das tabelas de Tickets | Sonnet | migration | intermediária (Prisma) |
| E10 | Gate: prova SMTP + `make check` **uma vez** | — | — | gate |

## Testes de isolamento obrigatórios

Integração contra `leadforge_test`, com um tenant B criado no teste (padrão de
`notification-config.integration.test.ts:31-32`).

1. Admin de B com `lf_space=myfamily`: `GET /api/painel/tickets` não traz nenhum
   chamado de A.
2. Admin de B: `GET/PATCH/DELETE /api/painel/tickets/<id de A>` → 404, e o
   chamado de A fica intacto.
3. Admin de B: download do anexo de A → 404, sem ler o arquivo.
4. Admin de B: `POST triagem`, `tarefa`, `vinculo-projeto`, `reenviar-abertura`
   e `projetos-elegiveis` num chamado de A → 404; nenhum token, e-mail ou
   evento criado.
5. Usuário com o vínculo com A **revogado** → 403 em todas as rotas de Tickets
   (a exceção de legado não se aplica).
6. Usuário sem nenhum vínculo depois do backfill: não existe (a consulta
   retorna 0).
7. Portal: visitante **logado em B** abre chamado no MyFamily → a OS nasce no
   tenant dono; o SLA vem do `PricingSettings` do dono.
8. Portal: `tenantId` no corpo é ignorado; espaço sem dono configurado → 404.
9. Portal: a lista de projetos e a logo vêm do tenant dono, nunca do visitante.
10. Triagem com limite, taxa e aprovador **diferentes** em A e B: a decisão usa
    só os de A, e o snapshot grava os de A.
11. Triagem e vínculo concorrentes no mesmo chamado (`Promise.all`): um único
    desfecho coerente, sem pedido de aprovação para chamado gratuito.
12. Master com `lf_admin_tenant=B`: vê e opera só os chamados de B, e a trilha
    registra B.
13. Trilha: abertura pública, link de aprovação, cron e triagem gravam o evento
    no tenant do chamado.
14. Numeração: aberturas simultâneas em A e B não colidem; `MF-0001` e
    `OS-<ano>-000001` podem existir nos dois, sem violar os `@@unique`.
15. Sino e e-mail de notificação: equipe de B não é notificada por chamado de A,
    e vice-versa.
16. Compatibilidade: os chamados existentes (`leadforge`) seguem listados; o
    número e o protocolo continuam a sequência; tokens de aprovação emitidos
    antes da mudança seguem válidos.

## Migrations e riscos

| # | Migration | Tipo | Risco e mitigação |
| --- | --- | --- | --- |
| M1 | Backfill: `TenantMembership` no tenant `leadforge` para cada usuário **sem nenhuma** linha de vínculo (`role` owner/member conforme `User.role`, `active` copiado), `ON CONFLICT DO NOTHING` — o mesmo idioma da migration `20260729210000_phase1_channel_foundation` | dados, idempotente | Quem teve o vínculo revogado **tem** linha e fica de fora (não devolve acesso tirado). Conferir antes na E0 quantos usuários serão afetados. |
| M2 | `ALTER COLUMN "tenantId" DROP DEFAULT` em `Ticket`, `TicketApproverConfig`, `TicketNotificationConfig`, `SpaceBrand` | schema, não destrói dado | Só depois da E8: qualquer caminho que ainda dependa do default passa a falhar, e isso é o objetivo. `Task`, `Notification`, `CommercialFlowEvent` e `PricingSettings` são de outros módulos e ficam para as etapas deles. |

**Não são necessárias** para a 2C: coluna `tenantId` em anexo, token ou
entrega (herdam pelo `Ticket`, com `onDelete: Cascade`), nem tabela de portal.
Uma tabela de portal só compensa quando outro tenant tiver portal próprio.

**Dados existentes:** por construção, todo chamado foi criado com a constante
ou com o default `leadforge`. A pré-checagem da E0 confirma isso em produção.
Se aparecer chamado em outro tenant (resíduo de teste), decida sobre ele antes
da E3.

**Compatibilidade com o MyFamily:** o caminho comercial
`/ChamadosMyfamilybrasil` não muda (rewrite para o mesmo formulário). Como o
tenant dono continua `leadforge`, a numeração `MF-xxxx`, o protocolo por ano, as
configurações de aprovação e aviso, os tokens em circulação, as `dedupKey` das
notificações e os caminhos dos anexos seguem valendo sem migração de dado.

**Riscos da execução:**

- regressão silenciosa se alguma função receber o escopo e continuar lendo
  outra fonte (é o que o E8 barra);
- usuários trancados se a E4 subir antes da E1;
- divergência de lock se a E6 for feita pela metade;
- `DEFAULT_TENANT_ID` diferente na VPS, que só a E0 revela.

## Critérios objetivos para liberar a 2C

1. `rg 'const TENANT_ID|getCurrentTenantId' Back_end/src/lib/tickets` → nada. O teste
   do E8 garante isso no CI.
2. Os 16 testes de isolamento acima passando contra `leadforge_test`.
3. Toda rota de `Front_End/src/app/api/painel/tickets/**` resolve o escopo por
   `resolveTicketsPanelScope`: `rg` confirma, e os testes 1 a 5 provam.
4. As rotas públicas usam só `ticketPortalTenantId` ou o token (testes 7 a 9).
5. Triagem e vínculo usam `ticket.tenantId` em todas as leituras dependentes e
   a mesma chave de lock (testes 10 e 11).
6. Zero usuário ativo sem vínculo (consulta da E0 repetida), e `createUser` cria
   o vínculo (teste).
7. E0 registrada: tenant dos dados existentes, e o valor efetivo de
   `DEFAULT_TENANT_ID` na VPS.
8. Prova SMTP e `make check` verdes **uma vez** no fim; CI verde na `main`
   depois do merge.
9. E2E `ticket-portal` e as suítes de Tickets e notificações passando sem
   alteração de asserção de comportamento existente.
