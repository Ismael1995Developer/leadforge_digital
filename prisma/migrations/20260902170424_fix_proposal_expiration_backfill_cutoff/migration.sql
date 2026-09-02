-- Hotfix pós-#274: o backfill da migration
-- 20260902142652_add_proposal_expiration_effects_applied_at (aplicado por
-- 20260902160115_add_proposal_expiration_claimed_at_backfill) foi AMPLO
-- demais: marcou "legado já processado" (expirationEffectsAppliedAt =
-- COALESCE(updatedAt, NOW())) TODA Proposal EXPIRED com o marker null,
-- sem distinguir duas situações bem diferentes:
--
--   (a) legado de verdade — já estava EXPIRED ANTES da coluna
--       `expirationEffectsAppliedAt` sequer existir. Correto marcar como
--       "já resolvido": o comportamento novo (cancelar follow-ups, mover
--       o Deal pra renegociação) só vale prospectivamente a partir do
--       rollout, nunca reconstruído pro passado.
--
--   (b) uma Proposal que expirou de verdade DEPOIS do rollout, pelo
--       mecanismo NOVO (`expireProposalById`) — mas cujo processamento
--       ainda estava genuinamente pendente (`appliedAt` ainda null) no
--       exato momento em que o backfill amplo rodou. O backfill (b)
--       marcaria essa Proposal como "concluída" por engano, mesmo que
--       `cancelProposalFollowUps`/`moveDealToRenegotiation` nunca
--       tivessem terminado de rodar — perdendo a chance de reparo pra
--       sempre (exatamente o bug que expirationEffectsAppliedAt existe
--       pra evitar).
--
-- Esta migration corrige (b) sem tocar (a): usa `finished_at` da migration
-- que introduziu a coluna (nunca um timestamp inventado/`NOW()` desta
-- migration) como o corte real de rollout. Qualquer Proposal EXPIRED cujo
-- `updatedAt` seja POSTERIOR a esse corte nunca pode ter sido marcada
-- "legado" com segurança — reseta `expirationEffectsAppliedAt` pra `NULL`
-- nessas, devolvendo-as à fila normal do sweep (`expireProposalById`).
--
-- Por que resetar (em vez de tentar decidir "foi concluída de verdade ou
-- não" linha a linha): reprocessar uma Proposal cujos efeitos JÁ tinham
-- concluído de verdade é uma operação SEGURA e sem custo observável —
-- `cancelProposalFollowUps` só mexe em follow-ups ainda PENDING (já
-- cancelados não mudam), a checagem de evento já existente evita duplicar
-- `proposal.expired`, e `moveDealToRenegotiation` já no-opa sozinha se o
-- Deal não estiver mais elegível (já em renegociação, já WON/LOST, ou já
-- não é mais a Proposal canônica). Já deixar uma Proposal genuinamente
-- incompleta marcada "concluída" pra sempre é o cenário perigoso — entre
-- as duas imprecisões possíveis, esta migration escolhe sempre a mais
-- segura (reprocessar de mais, nunca de menos).
--
-- Auditoria (2026-09-02, banco de dev): nenhuma Proposal EXPIRED existe
-- hoje neste banco (todas as fixtures de teste desta sessão já foram
-- limpas pelos próprios testes) — este UPDATE não tem nenhuma linha real
-- pra corrigir aqui agora; é uma correção de CORREÇÃO/SEGURANÇA pra
-- qualquer deploy real com tráfego de verdade entre as duas migrations
-- anteriores, nunca um reparo de dado já quebrado neste ambiente.
--
-- Idempotente: rodar 2x não muda nada na 2ª vez (a 1ª execução já deixou
-- `expirationEffectsAppliedAt = NULL` em tudo que o WHERE ainda bateria).
UPDATE "Proposal"
SET "expirationEffectsAppliedAt" = NULL
WHERE "status" = 'EXPIRED'
  AND "expirationEffectsAppliedAt" IS NOT NULL
  AND "updatedAt" >= (
    SELECT "finished_at"
    FROM "_prisma_migrations"
    WHERE "migration_name" = '20260902142652_add_proposal_expiration_effects_applied_at'
    ORDER BY "finished_at" ASC
    LIMIT 1
  );
