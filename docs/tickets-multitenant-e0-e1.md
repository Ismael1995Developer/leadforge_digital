# Tickets multi-tenant — E0 (inventário) e E1 (vínculo de usuários)

> **ESCOPO CONGELADO (2026-09-21).** Os Tickets MyFamily seguem single-tenant (dono
> `leadforge`). O **E1** e a correção da **F11** (E1b) foram entregues; o **E0 em produção** e o
> **backfill (M1)** ficam como projeto futuro — **não executar nesta fase**. A decisão e o que é
> garantido: `docs/architecture.md`, "Escopo multi-tenant desta fase".

Rodada de **2026-09-21**. Segue o plano de
`docs/auditoria-tickets-multitenant-2026-09-21.md` e a política de
`docs/politica-de-validacao.md`.

**Feito (E0/E1):** consultas de inventário somente leitura (E0) e `createUser`
criando o vínculo com o tenant na mesma transação (E1).
**Não feito, de propósito:** nenhum SQL foi executado em produção, na VPS ou em
`leadforge_dev`; nenhum backfill nem migration foi aplicado; a 2C não foi
iniciada. O que veio depois (E1b e a proteção dos Tickets, ao final deste
documento) está na seção "E1b e o congelamento de escopo".

## E0 — Inventário

Arquivo: `Back_end/database/sql/tickets-multitenant-e0.sql` (11 consultas, `Q01`–`Q11`).

```text
psql "<conexão do banco a inventariar>" -v ON_ERROR_STOP=1 -f Back_end/database/sql/tickets-multitenant-e0.sql
```

**Garantias.** A transação é `BEGIN TRANSACTION READ ONLY … ROLLBACK`: o Postgres
recusa qualquer escrita. As consultas só devolvem ids, papéis, datas e
contagens — nenhuma senha, e-mail, telefone ou conteúdo de chamado. Um teste
estático barra comando de escrita e coluna sensível que alguém acrescente
depois; um teste de integração executa **cada** consulta contra `leadforge_test`
(prova que os nomes de tabela e coluna existem) e confere a lógica com um
cenário montado (legado, revogado, dois tenants, sem dono, chamado órfão).

| Consulta | Pergunta | Como ler |
| --- | --- | --- |
| Q01 | Quais tenants existem e quantos vínculos cada um tem? | Hoje se espera um só (o padrão). Compare o id com `DEFAULT_TENANT_ID`. |
| Q02 | Panorama dos usuários | `papel_fora_do_vocabulario` deve ser 0. |
| Q03 | **Quais usuários são legados** (nenhuma linha de vínculo)? | São os que o M1 alcançaria. Sem e-mail: identifique pelo id. |
| Q04 | Quem tem **todos** os vínculos revogados? | O M1 nunca pode tocar nestes. Nada no código revoga vínculo: toda linha veio de edição manual. |
| Q05 | Quem tem vínculo ativo em mais de um tenant? | O JWT usa o mais antigo, e o papel de admin é global (F8). |
| Q06 | Vínculo ativo de usuário desligado ou de tenant inativo | Inconsistência a decidir. |
| Q07 | Tenant ativo sem dono ativo | Só o Master alcança Configurações desse tenant. |
| Q08 | Chamados por tenant e espaço | `tenant_inexistente = true` é resíduo: decidir antes da E3. `Ticket.tenantId` não tem FK. |
| Q09 | Configurações (aprovador, avisos, preço, logo) por tenant e espaço | Devem estar no mesmo tenant dos chamados (Q08). |
| Q10 | Notificações `ticket.*` por tenant e quantas são de quem não tem vínculo ativo | A E4 passará a recusá-las. |
| Q11 | Quantos usuários o sino de chamados alcança hoje e quantos ficam de fora só por falta de vínculo (F6) | Edite o CTE `alvo` para o tenant e o espaço. |

### O que depende da sua confirmação

1. **Rodar o E0** no banco de produção (você opera) e me devolver o resultado —
   ou dizer que posso rodar em outro banco.
2. **Valor de `DEFAULT_TENANT_ID` na VPS** (é um identificador, não um segredo).
   O SQL não lê variável de ambiente. Ausente vale `leadforge`; **definida e
   vazia** fazia o JWT sair com `tenantId: ""` — corrigido no E1b: agora falha
   (ver "E1b e o congelamento de escopo"). **Não é preciso definir a variável.**
3. **Q08:** o tenant dono dos chamados existentes é mesmo o padrão? Há chamado em
   tenant que não existe?
4. **Q03:** quantos legados existem e quais estão em uso (`lastLoginAt`)? Algum
   deles é dono da conta esperado?
5. **Q04:** há vínculo revogado? Foi intencional? (Define se o M1 precisa de
   exceção nominal.)
6. **Existe ou existirá um segundo tenant real?** Se sim, quando. Isso decide a
   urgência da F11 abaixo.
7. **Alguém cria usuário fora do painel** (script, SQL manual, seed em produção)?
   Só o painel e `Back_end/database/seed.ts` criam usuário no código.
8. **Decisão do M1** (papel `member` e vínculo ativo — ver mais abaixo).

## E1 — `createUser` cria o vínculo, na mesma transação

Arquivos de produção (2):

- `Back_end/src/lib/usuarios/repository.ts` — `createUser(input, { tenantId })`: usuário e
  `TenantMembership` na mesma `$transaction`. `tenantId` é obrigatório e sem
  padrão. Só INSERE: e-mail já cadastrado é 409, sem tocar no usuário existente
  nem nos vínculos dele.
- `Front_End/src/app/api/painel/usuarios/route.ts` — o tenant sai de `requireTenantAdmin()`
  (dono ou Master; o alvo do Master já é validado no banco) e passa por
  `assertTenantMembership()`, a regra compartilhada que também confere que o
  tenant está ativo — inclusive o tenant "de casa" do Master, que o guard não
  valida. O corpo da requisição não participa: `createUserSchema` descarta chave
  desconhecida.

**Decisões e por quê**

| Decisão | Motivo |
| --- | --- |
| Papel do vínculo é sempre `member`, mesmo para `role: "admin"` | `owner` dá acesso a Configurações; quem cria contas não pode fabricar donos. O default do schema é `"admin"`, fora do vocabulário `owner`/`member`: por isso é explícito. |
| Vínculo nasce **ativo** mesmo com a conta desligada | O login é barrado por `User.active` (`Front_End/src/auth.ts:174`). Vínculo inativo quer dizer "revogado"; se uma conta só desligada nascesse com vínculo inativo, reativá-la a deixaria sem tenant e os dois significados se misturariam. |
| A existência do tenant fica por conta da FK | Permite provar o rollback com uma falha **real** do banco, sem mock: a FK recusa o vínculo depois de o usuário já ter sido aceito na mesma transação. |
| Não há upsert | Nada aqui pode restaurar um vínculo revogado. |

**Compatibilidade com o legado:** usuários sem vínculo continuam funcionando (o
JWT cai no tenant padrão, e a exceção estreita de
`Back_end/src/lib/notificacoes/tenant.ts` segue intacta). `createUser` não toca em
nenhum vínculo existente. Um Master legado, sem vínculo, cria conta no tenant do
contexto dele, provado como ativo.

### Testes (28 + 33, todos contra `leadforge_test`)

| Arquivo | O que prova |
| --- | --- |
| `Back_end/src/lib/usuarios/repository.tenant.integration.test.ts` (10) | Vínculo no tenant certo e em nenhum outro; papel sempre `member`; conta desligada com vínculo ativo; **rollback real** (tenant inexistente e tenant vazio: o usuário não sobra); e-mail repetido é 409 e vínculo **revogado continua revogado**; legado intocado. |
| `Front_End/src/app/api/painel/usuarios/tenant.integration.test.ts` (18) | Dono de A cria em A e dono de B em B; `tenantId`, `membership` e `tenantRole` no corpo são ignorados; cookie de tenant é ignorado para quem não é Master; token que afirma tenant sem vínculo → 403; sem sessão 401, colaborador e admin não-dono 403; vínculo revogado → 403 e nada é reativado; **Master alternando A → B → A**, com cookie de tenant inativo, sem vínculo (legado) e com tenant do contexto inativo. |
| `Back_end/database/sql/*.test.ts` e `*.integration.test.ts` | O SQL do E0 e a proposta do M1, como descrito acima. |

**Os testes sabem falhar** (mutação, com o código restaurado em seguida): sem a
transação, falham exatamente os 3 testes transacionais; com papel `owner`, 3;
com o vínculo herdando `User.active`, 1; com o tenant lido do corpo, 1. No SQL:
remover o `NOT EXISTS` do M1 e trocar o papel por `owner` são pegos; injetar
`DELETE` ou uma coluna de e-mail no E0 derruba 4 dos 6 testes estáticos.

## Achados novos

Nenhum é consequência do E1; todos já existiam. Estão aqui porque a
identidade dos usuários é o assunto desta rodada.

### F11 — Crítica quando houver um segundo tenant: usuários de outro tenant são lidos, editados e apagados

**CORRIGIDA (E1b).** Toda rota de usuário exige que o alvo seja membro ativo do tenant de quem
age (404 para o resto, sem confirmar que o id existe); conta compartilhada entre tenants ou Master
só o Master altera; o "último administrador" é por tenant e serializado por lock; legado
sem vínculo fica visível e utilizável, mas sem operação sensível (403). O texto abaixo descreve o
defeito original.

- `PATCH` e `DELETE` de `/api/painel/usuarios/[id]` exigem só
  `requireTenantAdmin()`. O `PATCH` **descarta o resultado**; o `DELETE` só o usa
  para não apagar a própria conta — nenhum dos dois olha o tenant do alvo
  (`Front_End/src/app/api/painel/usuarios/[id]/route.ts:22,67`).
- `getUser`, `updateUser` e `deleteUser` buscam por `id` puro, sem tenant
  (`Back_end/src/lib/usuarios/repository.ts:57,122,167`). `updateUser` grava
  `data.password` (`:161`).
- `GET /api/painel/usuarios` exige `requireAdmin()` (nem dono) e `listUsers()`
  devolve todos (`route.ts:17-18`, `repository.ts:35`).

**Cenário:** dono do tenant B envia `PATCH /api/painel/usuarios/<id de um
usuário de A>` com `{ "password": "…" }` e assume a conta, ou a apaga com
`DELETE`. Hoje, com um só tenant, é latente.

**Ordem obrigatória (resolvida sem o M1):** filtrar por vínculo antes do backfill faria os
usuários legados sumirem do painel. O E1b evitou isso mantendo o legado **visível** no tenant
padrão e negando só as operações sensíveis sobre ele.

### Outros pontos, menores

- **Seed cria admin sem vínculo** (`Back_end/database/seed.ts:19`): um ambiente novo nasce
  sem dono de conta, e o único caminho de usuário fora do painel continua
  gerando legado. Anterior ao E1; decidir se o seed também vincula (só se não
  existir linha, para não restaurar revogado).
- **Cookie de tenant inválido cai no tenant do Master, sem aviso**
  (`Back_end/src/lib/tenant/ownership.ts:107`). Para leitura é aceitável; para *criar*
  conta, o Master que acha que está em B pode criar em A. O teste fixa só que
  o tenant inativo nunca recebe a conta.
- **Criação de usuário pelo Master em outro tenant não é auditada**, embora
  `ownership.ts` cite o §6. `recordActivity` já existe e
  `access.crossTenant` já é calculado (usado em `acessos/exportar`). Fora do
  escopo; decisão sua.
- **`vinculos` inválido devolve 400 depois de a conta já existir**
  (`route.ts`, `replaceUserSpaceRoles` roda após `createUser`). Anterior ao E1;
  o vínculo com o tenant é seguro (está dentro de `createUser`), o que fica
  fora da transação são os vínculos de espaço.

## M1 — backfill a decidir

Arquivo: `Back_end/database/sql/tickets-multitenant-m1-backfill.proposta.sql`. **Não é
migration e não foi aplicado.** Cria um vínculo para cada usuário **sem nenhuma
linha de vínculo** (a lista de Q03), no tenant informado.

- **Ensaio por padrão:** termina em `ROLLBACK` e devolve
  `vinculos_criados`. Tem placeholder `<TENANT_ID>` que precisa ser
  substituído. Só vira `COMMIT` por decisão deliberada, como migration revisada.
- **Nunca restaura vínculo revogado** (quem tem qualquer linha é ignorado; só
  há `INSERT … ON CONFLICT DO NOTHING`), nunca altera linha existente, nunca
  promove.
- **Provado em `leadforge_test`**, numa transação revertida: vincula só o
  legado; o revogado segue revogado; quem tem vínculo só em outro tenant não é
  tocado; rodar de novo cria 0; a reversão é real.

**Diferenças em relação ao plano da auditoria** (revisar e confirmar):

| Auditoria | Proposta | Motivo |
| --- | --- | --- |
| Papel `owner`/`member` conforme `User.role` | Sempre `member` | Preserva exatamente o efeito de hoje: sem vínculo ninguém é dono. Virar dono deve ser ato explícito. (A migration de julho deu `owner` aos admins da época; usuários criados depois pelo painel nunca o tiveram.) |
| `active` copiado de `User.active` | Sempre `true` | Pelo mesmo motivo do E1: vínculo inativo precisa significar só "revogado". |

**Para virar migration:** respostas do E0 (itens 3 a 5 e 8) → substituir o
tenant → rodar o ensaio em uma **cópia** do banco → arquivo em
`Back_end/database/migrations/` → `Q03` deve dar 0 depois.

## Preparação para a E2

**Portas que a E2 pode assumir prontas**

- Todo usuário novo já nasce com vínculo ativo (E1).
- `assertTenantMembership` é a prova de vínculo compartilhada; a
  `resolveTicketsPanelScope` deve chamá-la em vez de reimplementar. A mesma
  regra já é usada por `notificacoes/tenant.ts`.
- Os dois arquivos de teste de rota/repositório deste E1 são o molde da suíte de
  isolamento da E2 (sessão e cookie simulados; guard, prova e Postgres reais).

**O que precisa estar resolvido antes**

1. **Respostas do E0** (sobretudo `DEFAULT_TENANT_ID`, Q08 e Q03).
2. **M1 decidido e aplicado**, e `Q03 = 0` em produção. Sem isso, a exigência
   de vínculo da E2/E4 tranca os legados.
3. **Regra de legado:** hoje `resolveNotificationTenantId` aceita quem nunca teve
   vínculo. A E2 a move para `lib/tenant/`. Depois do M1 ela só é alcançada pelo
   seed e por inserção manual: mantenha-a até `Q03 = 0` **e** o seed corrigido;
   só então decida removê-la.
4. **F11 (E1b)** antes de existir qualquer segundo tenant.
5. **Decisão sobre o Master:** o cookie inválido cair no tenant de casa é aceito
   para as rotas de Tickets, ou a E2 passa a recusar?

**Ordem sugerida:** E0 (você) → decisão do M1 → M1 → **E1b** → E2 → E3…

## Validação (política `docs/politica-de-validacao.md`)

Nível **intermediário** (mudança em autenticação/identidade): testes focados,
`typecheck` uma vez, `eslint` e `prettier` nos arquivos alterados. **Sem
`make check` e sem build** nesta rodada: o gate roda uma vez, no fim da série.
Os resultados estão no relatório da rodada.

## E1b e o congelamento de escopo

Decisão do proprietário (2026-09-21): os Tickets MyFamily seguem **single-tenant,
dono `leadforge`**; o multi-tenant completo é projeto futuro
(`docs/PLANO-EVOLUCAO-SAAS.md`). Nada de E2–E9, E0 em produção ou backfill agora.
O que foi feito, no mínimo para esse escopo — o que é garantido e onde está em
`docs/architecture.md`, "Escopo multi-tenant desta fase":

| O quê | Arquivos |
| --- | --- |
| Guards dos Tickets e o dono como constante do servidor | `Back_end/src/lib/tickets/scope.ts`; uma linha em cada rota de `api/painel/tickets/**` e `relatorios/tickets` |
| Portal e trilha sem depender da sessão do visitante; link de aprovação só do dono | `Back_end/src/lib/tickets/repository.ts` (4 pontos), `project-link-repository.ts` |
| Gestão de usuários (F11) | `Back_end/src/lib/usuarios/tenant-scope.ts`, `repository.ts`, rotas `api/painel/usuarios/**` |
| Admin inicial com vínculo na mesma transação | `Back_end/database/seed-admin.ts`, `Back_end/database/seed.ts` |
| `DEFAULT_TENANT_ID` vazio falha; único leitor | `Back_end/src/lib/tenant/default.ts`, `Front_End/src/auth.ts` |

**Legado.** Conta sem nenhuma linha de vínculo é preservada: opera os Tickets, aparece
na lista do tenant padrão e tem a jornada operável. Operação sensível sobre ela
(senha, e-mail, papel, apagar, 2FA, salário) → 403 com o motivo — nem o Master a
contorna, porque a titularidade não está provada. Só o backfill (M1, futuro) muda isso.

**Uma reversão parcial de comportamento da 2B, de propósito:** as Configurações de
Tickets (aprovadores, avisos) passaram a exigir o tenant `leadforge`. Antes, o dono de
outro tenant, ou o Master com o cookie noutro tenant, salvava a configuração lá — e a
triagem, presa ao `leadforge`, nunca a lia. A lógica por tenant continua no código; só
deixou de ser alcançável de fora do dono. Os testes da 2B que descreviam o dono de B
gravando em B agora afirmam o 403 e que nada é gravado.

**Pendências deste escopo** (não bloqueiam): o cron de escalonamento ainda varre
chamados de qualquer tenant (só existe o `leadforge`); `listTeam`/`/api/painel/equipe` e
a jornada/relatórios por pessoa ainda não filtram por tenant (nomes e ids apenas); e a
criação de usuário pelo Master em outro tenant não é auditada (`recordActivity`).
