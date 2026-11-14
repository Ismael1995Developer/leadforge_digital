# Feature-031 — LegisPro: auditoria e correções

| Campo        | Valor                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------ |
| Status       | Executada (etapas 031.1 a 031.7 entregues em PRs; etapa 0 e itens de decisão pendentes)    |
| Área         | LegisPro (`Projetos/legispro`, repositório próprio) + este registro                        |
| Branch       | `feat/feature-031-N-nome-curto` no repositório do LegisPro, uma por etapa, a partir da `origin/main` |
| Criado em    | 2026-11-13                                                                                 |
| Responsável  | Dono pediu / Claude executa                                                                |
| Relacionados | Features 024–030; `docs/legispro/*` no repositório do LegisPro                             |

## 1. Objetivo

Corrigir as falhas encontradas na auditoria do LegisPro (`origin/main` =
788e29e): vazamento entre escritórios, datas e valores gravados errados,
duplicidades em importação e lembretes, deploy que sobe antes da migration e
restos do site da Karine dentro do SaaS.

## 2. Escopo

- **Entra:** etapas 0 e 031.1 a 031.7, abaixo.
- **Fica de fora (vira Feature própria):** 2FA (TOTP) no login para ADMIN e
  Master; `tenantId NOT NULL` nas ~30 tabelas; separar o
  `LEGISPRO_PLATFORM_SECRET` por uso e chave própria para cifrar tokens do
  Google; índices compostos e de FK; logout que invalida o JWT;
  `nodemailer@10`; limpeza dos ~98 `!important` do `globals.css`; reparo dos
  dados já gravados errados (audiências −3 h, possíveis acordos duplicados,
  o que a etapa 0.3 achar).

## 3. Fluxo atual (achados conferidos no código)

- Audiência: `process-repository.ts:690/739` grava `new Date(input.date)` com
  texto sem fuso, servidor em UTC → 3 h antes do digitado.
- `money.ts:12`: `"1.500"` sem vírgula vira 1,5.
- `process-repository.ts:328/381`: `connect`/`set` de partes contrárias e
  etiquetas sem conferir o escritório; a resposta devolve nome e CPF/CNPJ.
- `users/repository.ts:60`: o cargo "Administrador" vira `role: ADMIN`; quem
  tem `users:MANAGE` pode se dar esse cargo.
- `Post` sem `tenantId`; rotas `api/painel/posts` liberadas a qualquer titular.
- Compose de produção do repositório não passa `LEGISPRO_PLATFORM_SECRET`,
  `LEADFORGE_BRIDGE_URL` nem `SIJ_API_TOKEN`; o app sobe pelo Watchtower sem
  migration automática e o health só faz `SELECT 1`.
- Demais achados (agenda/Google, lembretes, dashboard, importação, cabeçalhos,
  dependências) estão nas etapas.

Já resolvido na `main`: BOM das migrations; `public_url` 127.0.0.1;
Financeiro e Recorrências (idempotência, arredondamento, cron com 500);
modo suporte da Feature-030.

## 4. O que já existe e será reutilizado

| Necessidade | Existente | Decisão |
| --- | --- | --- |
| Validar relações do mesmo escritório | `assertRelations` em `src/lib/acoes/repository.ts`; `assertUserInTenant` | Usar |
| Data/hora em São Paulo | `parseDateTimeInput`, `agendaWhenLabel`, `formatDateTimeBR`, `toDateOnlyRange` | Usar |
| Saldo em aberto e receita líquida | `sumOpenBalance`, `officeNetRevenueOpenAmount`, `sumMoney` | Usar |
| Comparação de segredo | `timingSafeEqual` do `cron/sij-publications` | Estender aos outros crons |
| Trava de banco em scripts | `assertLocalDevDatabaseUrl` (`prisma/local-dev-guard.ts`) | Usar no lugar da regex |
| Senha temporária | `requireNoPendingPasswordChange` | Usar em `requireAdmin` |

Não se cria tabela, service, endpoint nem dependência nova. A busca prévia de
cada correção é feita no início da etapa (`local_search`, depois Grep).

## 5. Arquitetura escolhida

Correções na camada `src/lib` do LegisPro (regra) e nas bordas das rotas
(guard e validação). Sem arquitetura paralela. Alternativa descartada para o
deploy: bloquear o publish por migration nova (mais manual); escolhido
`migrate deploy` no início do container.

## 6. Regras de negócio

- Todo id recebido (cliente, parte, etiqueta, responsável, atribuído) precisa
  pertencer ao escritório da sessão.
- Só ADMIN concede o cargo Administrador e só reseta usuário de privilégio
  igual ou menor.
- Hora digitada é hora de São Paulo; data de pagamento é dia civil.
- Importação e lembrete são idempotentes: quem não reivindica o registro não
  executa.

## 7. Dados e migrations

Migrations novas (nunca editar as aplicadas): `AgendaEvent` unique com
`tenantId`; FKs de `SupportEntry`; eventual remoção de `Post` só em etapa
futura, após conferir backup. Dados já gravados não são "limpos" por estas
etapas.

## 8. Segurança

Achados S1/S2 ganham `SEC-018` em diante em
`cybersecurity/padrao-de-seguranca.md`, sem detalhe de exploração. Guard,
tenant, Zod, idempotência e segredo são o centro das etapas 031.1, 031.4,
031.5 e 031.7. Segredos só por variável de ambiente ou `*_FILE`.

## 8.1 UX/UI e performance

031.2 remove banner de cookies e rastreadores do painel; 031.6 cria
`global-error.tsx`, `error.tsx`, `loading.tsx` e o alvo `#main-content`.
031.5 troca a busca do Kanban por consulta sem corte dos abertos.

## 9. Etapas de entrega

| Etapa | Objetivo | Risco | Critério de aceite |
| --- | --- | --- | --- |
| 0 | Script só leitura na VPS (variáveis presentes, agendador do cron, linhas apagadas pelas migrations 170000/180000, `tenantId` nulo, proxy `X-Forwarded-For` e tamanho de corpo) | Nenhum | Respostas do dono; ajusta 031.6 e 031.7 |
| 031.1 | Isolamento entre escritórios e escalada de privilégio; callback Google com `state`; senha temporária | Médio | Teste com 2 escritórios por caso |
| 031.2 | Remover blog, contato, geolocalização, Meta global (ou restringir a Master se alimentar a rentabilidade), rastreadores, demo de bookings, resíduos e dependências sem uso | Médio | `make check`; painel visto no navegador sem GA/Meta/banner |
| 031.3 | Datas e fusos (audiência, lembrete, recebido do mês, serial do Excel) | Baixo | 14:30 digitado aparece 14:30 em tela, Kanban e e-mail |
| 031.4 | Dinheiro e importação (`"1.500"`, lote duplo, planilha de erros, saldo do Dashboard) | Médio | Testes de cada caso |
| 031.5 | Agenda/Google e lembretes (exclusão que volta, envio duplo, cron por escritório, ofsets, Kanban, unique, aviso por escritório) | Médio | Testes com Google mockado e 2 escritórios |
| 031.6 | Deploy, infra e dependências (`migrate deploy` no início, health, workflow só na `main`, variáveis e cron, `next@15.5.29`, Node 22, imagens, cabeçalhos, `.gitattributes`, páginas de erro, travas de banco) | Alto | Log mostra o migrate; `/api/health` 200 e 503 com migration pendente |
| 031.7 | Endurecimento (rate limit, login, reset, IA, SIJ PARTIAL, Kanban de ações, `SupportEntry`, upload) | Baixo | Testes focados |

## 10. Validação

Por etapa: testes focados, `make check` antes do PR (do repositório do
LegisPro), integração só contra o Postgres paralelo de dev; as falhas de
fixture conhecidas de `src/lib/tenant/*.integration` são registradas como
preexistentes. UI vista no navegador (`next start -p 3102`, banco descartável
`*_test`). Deploy conferido pelo dono na VPS.

## 11. Riscos e pontos em aberto

- Etapa 0 decide o tamanho de 031.6 (variáveis, cron) e de reparos.
- Migrations 170000/180000 apagaram linhas sem condição: confirmar no backup
  se havia dados.
- Meta global: remover ou restringir depende de a rentabilidade usar a
  sincronização.
- `crm/track`: ver quem chama antes de remover.
- A pasta local do LegisPro está 12 commits atrás da `origin/main`; cada
  etapa parte da `origin/main` atualizada.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-13 | Plano | Auditoria (~60 achados) e plano aprovado | — | Decisões: site da Karine sai do SaaS; `migrate deploy` no start; 2FA em feature separada |
| 2026-11-13 | 0 | Script somente leitura da VPS escrito; aguarda o dono rodar | — | Resultado define o tamanho de 031.6 e 031.7 |
| 2026-11-13 | 031.1 | Isolamento entre escritórios e escalada de privilégio | legispro #21 (mergeado) | Ver "Desvios da 031.1" abaixo |
| 2026-11-13 | 031.2 | Site da Karine fora do SaaS (blog, contato, geolocalização, rastreadores, Meta só da plataforma, resíduos, 22 dependências) | legispro #22 (mergeado) | `api/crm/track` e os hooks/`lib/behavior-tracker` ficaram (sem uso, mas referenciados por teste) |
| 2026-11-13 | 031.3 | Datas e fusos (audiência −3 h, lembrete +3 h, recebido do mês, serial do Excel) | legispro #23 (mergeado) | Audiências já gravadas continuam 3 h adiantadas: reparo é script à parte, aprovação do dono |
| 2026-11-13 | 031.4 | Dinheiro e importação (milhar, lote duplo, planilha de erros, saldo parcial do Dashboard) | legispro #24 (mergeado) | Dashboard soma receita BRUTA (como já fazia); a doc de `office-revenue.ts` diz líquida: decisão do dono |
| 2026-11-14 | 031.5 | Agenda, Google e lembretes (envio único, cron por escritório, marca de origem, Kanban, unique por escritório) | legispro #25 (mergeado) | Migration `20261114120000`. Eventos publicados antes não têm a marca. **Não feito:** e-mail de aviso por escritório (precisa de decisão de produto) |
| 2026-11-14 | 031.6 | Deploy, infra e dependências (migra antes de subir, health, cron, variáveis, next 15.5.29, Node 22, headers, páginas de erro, trava de banco) | legispro #26 (mergeado) | Compose não foi subido de verdade; conferir `legispro_cron` e o `migrate` no primeiro deploy |
| 2026-11-14 | 031.7 | Endurecimento (login, reset, IA, SIJ, Kanban de ações, SupportEntry, upload) | legispro #27 (aberto) | Migration `20261114130000`. **Não feito:** limite por IP (depende do proxy: etapa 0.5) |

**Pendências que sobram do plano:**

- **Etapa 0** (script na VPS) segue sem resposta: define o limite por IP (031.7), o tamanho do reparo de dados e a conferência das variáveis em produção.
- **Reparo de dados:** audiências −3 h; possíveis acordos duplicados por lote duplo; linhas apagadas pelas migrations 170000/180000 (conferir backup).
- **Decisões do dono:** Dashboard bruto × líquido; e-mail de aviso da agenda por escritório (onde configurar).
- **Fora do plano, viram Feature própria:** 2FA no login, `tenantId NOT NULL`, separar o segredo da ponte, índices, nodemailer 10 / Prisma 7 (5 vulnerabilidades altas), limpeza do `globals.css`.
- **Verificação em produção (dono):** depois do `:latest`, o app roda `migrate deploy` sozinho (backup antes); `legispro_cron` com `[cron] ... ok` no log; `/api/health` 200.

**Desvios da 031.1 (em relação ao plano):**

- Novo módulo `src/lib/tenant/assert-in-tenant.ts` (`assertActiveMembers`, `assertAllFound`): a busca prévia achou `assertRelations` (acoes) e `assertUserInTenant` (users), ambos privados e específicos; não serviam para processos, contratos e lembretes.
- `createUser`, `resetUserPassword`, `revokeUserSessions` e `deleteUser` ganharam `actorRole` obrigatório e a trava "só ADMIN mexe em ADMIN" (além de `updateUser`). Revogar sessão e excluir foram incluídos por serem o mesmo defeito em código irmão.
- `requireAdmin` e `requireProfitabilityAccess` passam a recusar senha temporária.
- Callback do Google: sem `state` válido do admin logado, ou em sessão de suporte, não grava.
- Fora do escopo desta etapa, anotado: `reminders` e prazos/audiências ainda usam `new Date(...)` para datas (vai na 031.3).
- Validação feita: `tsc`, Prettier e ESLint nos arquivos tocados; Vitest completo (3758 passaram). 3 arquivos de integração do banco paralelo (`mt1`, `tenant-admin-real`, `tenant-isolation`) falham por fixture ausente, como já registrado antes; não foram reexecutados na base nesta etapa. Teste novo falha sem a correção (14 falhas com o código antigo). `make check` completo (build) ainda não rodou.
