-- Hotfix final PR 8, itens 1/2/7: lease temporária pro claim de efeitos de
-- expiração (`expirationEffectsClaimedAt`, aditiva/nullable) + backfill de
-- rollout das Proposals EXPIRED que já existiam ANTES de
-- `expirationEffectsAppliedAt` existir (migration
-- 20260902142652_add_proposal_expiration_effects_applied_at).
--
-- Sem este backfill, toda Proposal EXPIRED histórica nasceria com
-- `expirationEffectsAppliedAt IS NULL` e o sweep novo (que trata
-- "EXPIRED + appliedAt null" como "efeitos pendentes, reprocessar") ia
-- reabrir Deals antigos que já estavam resolvidos há muito tempo — nunca
-- é possível reconstruir de verdade se os efeitos de uma expiração de
-- meses atrás já rodaram ou não, então o comportamento do PR 8 vale só
-- PROSPECTIVAMENTE a partir deste rollout: toda EXPIRED de antes dele é
-- tratada como legado já processado (nunca reprocessada), e só uma
-- expiração que aconteça DEPOIS deste backfill passa pelo claim/lease
-- novo de verdade.
--
-- Idempotente: o WHERE só bate em quem ainda não foi marcado (rodar esta
-- migration 2x não altera nada na 2ª vez).

-- 1) Lease temporária (ver comentário completo em schema.prisma).
ALTER TABLE "Proposal" ADD COLUMN     "expirationEffectsClaimedAt" TIMESTAMP(3);

-- 2) Backfill de rollout: EXPIRED histórica vira "legado processado".
-- `updatedAt` é o melhor proxy disponível pra "quando isso foi resolvido"
-- (é tocado por qualquer escrita na Proposal, incluindo a que a levou a
-- EXPIRED); `NOW()` é só um fallback defensivo (`updatedAt` nunca é null
-- no schema, então na prática sempre vence o `COALESCE`).
UPDATE "Proposal"
SET "expirationEffectsAppliedAt" = COALESCE("updatedAt", NOW())
WHERE "status" = 'EXPIRED'
  AND "expirationEffectsAppliedAt" IS NULL;
