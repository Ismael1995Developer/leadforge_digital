-- PR10 hotfix pós-#291 (P1 legado): repara Meetings criadas ANTES do
-- isolamento multi-tenant (#291), quando `startMeeting` gravava
-- `Meeting.tenantId = 'leadforge'` hardcoded enquanto a Task-âncora (criada
-- por `createTask`, que já resolvia o tenant real via
-- `getCurrentTenantId()`) ficava no tenant CORRETO. Sem este backfill, o
-- filtro tenant-safe introduzido no #291 tornaria essas Meetings
-- inacessíveis pro tenant real (presas em "leadforge", órfãs pro tenant de
-- verdade). Migration DATA-ONLY — nenhuma alteração de schema.
--
-- Fonte de verdade: a Task-âncora (`Meeting.taskId -> Task.id`) só é
-- autoritativa quando a associação é INEQUÍVOCA — `Meeting.taskId =
-- Task.id`, `Meeting.tenantId = 'leadforge'`, `Task.tenantId <>
-- 'leadforge'`, `Meeting.space = Task.space`. Nunca infere por
-- `createdById` (um usuário pode pertencer a mais de um tenant) e nunca
-- tenta adivinhar quando `taskId` é null (sem âncora confiável, o INNER
-- JOIN abaixo já exclui essas linhas naturalmente — ficam como estão).
--
-- Ordem importa: o `ProjectPlan` é realinhado PRIMEIRO, enquanto
-- `Meeting.tenantId` AINDA vale 'leadforge' — o mesmo marcador usado pra
-- identificar exatamente as Meetings "efetivamente reparadas" por esta
-- migration. Só depois a própria `Meeting` é corrigida. Isso escopa o
-- UPDATE do ProjectPlan estritamente às Meetings reparadas aqui, nunca a
-- um ProjectPlan não relacionado. `clientId`/`dealId` da Meeting nunca são
-- tocados.
--
-- Idempotente: depois de corrigida, `Meeting.tenantId = Task.tenantId`,
-- então a mesma condição (`Meeting.tenantId = 'leadforge' AND
-- Task.tenantId <> 'leadforge'`) não bate mais numa 2ª execução — nem
-- aqui, nem no realinhamento do ProjectPlan (mesma condição).
--
-- Auditoria (2026-09-05, banco de dev): nenhuma Meeting/ProjectPlan real
-- existe hoje neste banco fora das fixtures dos próprios testes (já
-- limpas por eles) — este backfill não corrige nenhuma linha real neste
-- ambiente; é uma correção de predicado pra qualquer deploy real com
-- histórico de mais de um tenant.
--
-- Hotfix de atomicidade (2026-09-05, revisão pós-#292, P1): este projeto
-- roda Prisma 5.22.0, não a geração mais recente — `BEGIN`/`COMMIT`
-- explícitos aqui não dependem de nenhuma suposição sobre como o Prisma
-- Migrate envolve (ou não) o arquivo numa transação implícita nesta
-- versão. Os dois UPDATEs e o assertion fail-closed abaixo rodam como uma
-- única unidade atômica: se o assertion disparar "division by zero", o
-- Postgres desfaz os dois UPDATEs também — nenhum backfill parcial fica
-- commitado quando existe um mismatch ambíguo não coberto pelo padrão
-- conhecido.
BEGIN;

-- 1. ProjectPlan (gerado pelo endMeeting legado, mesmo bug de tenant
--    hardcoded) — realinhado ANTES da Meeting, usando o marcador
--    'leadforge' que identifica exatamente as Meetings reparadas abaixo.
UPDATE "ProjectPlan" AS pp
SET "tenantId" = t."tenantId",
    "space" = m."space"
FROM "Meeting" m
JOIN "Task" t ON t.id = m."taskId"
WHERE pp."meetingId" = m.id
  AND m."tenantId" = 'leadforge'
  AND t."tenantId" <> 'leadforge'
  AND m."space" = t."space";

-- 2. Meeting — mesma condição inequívoca do ProjectPlan acima.
UPDATE "Meeting" AS m
SET "tenantId" = t."tenantId"
FROM "Task" t
WHERE m."taskId" = t.id
  AND m."tenantId" = 'leadforge'
  AND t."tenantId" <> 'leadforge'
  AND m."space" = t."space";

-- 3. Fail-closed: depois do backfill seguro acima, qualquer Meeting com
--    Task-âncora existente cujo tenantId OU space ainda divirja da Task é
--    um padrão NÃO coberto por este backfill (ex.: space divergente entre
--    Meeting e Task) — aborta a migration/deploy em vez de deixar passar
--    silenciosamente ou "consertar" um caso ambíguo por adivinhação.
--    Sem bloco PL/pgSQL (DO $$/RAISE) de propósito: o corpo desta
--    migration (entre BEGIN/COMMIT) é lido e reexecutado nos testes de
--    integração dentro de um `prisma.$transaction(...)` real (ver
--    migration.integration.test.ts) — um `DO $$ ... $$` com `;` internos
--    quebraria o parser de statements do teste, que ainda separa por `;`.
--    `1 / 0` (constante pura) NÃO funciona aqui — o planner do Postgres
--    faz constant-folding de `1/0` e lança "division by zero" na hora de
--    PLANEJAR a query, independente do resultado do EXISTS (confirmado
--    manualmente: `SELECT CASE WHEN EXISTS(...) THEN 1/0 ELSE 1 END`
--    falha SEMPRE, mesmo sem nenhum mismatch). O divisor precisa DEPENDER
--    do EXISTS pra deixar de ser constante — `1 / (CASE WHEN EXISTS(...)
--    THEN 0 ELSE 1 END)` só divide por zero quando o EXISTS é verdadeiro.
--    O comentário acima é o "erro claro" de verdade (fica junto do
--    statement que falhou em qualquer log/deploy).
SELECT 1 / (
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM "Meeting" m
      JOIN "Task" t ON t.id = m."taskId"
      WHERE m."tenantId" <> t."tenantId" OR m."space" <> t."space"
    )
    THEN 0
    ELSE 1
  END
);

COMMIT;
