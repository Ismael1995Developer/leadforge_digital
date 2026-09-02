-- Hotfix pós-#275 (revisão do P1 restante): a migration
-- 20260902170424_fix_proposal_expiration_backfill_cutoff (já aplicada e
-- MERGEADA em main — nunca editada aqui) reseta expirationEffectsAppliedAt
-- pra NULL em TODA Proposal EXPIRED pós-rollout com o marker preenchido,
-- sem checar se os efeitos realmente ficaram incompletos. Isso reabre (e
-- devolve pro sweep) até expirações que já tinham terminado corretamente,
-- só por terem acontecido depois do corte de rollout.
--
-- Evidência SEGURA de que applyExpirationEffects rodou até o penúltimo
-- passo: existe um CommercialFlowEvent tipo 'proposal.expired' pra esta
-- Proposal (logado depois de cancelProposalFollowUps, antes de mover o
-- Deal). Esta migration estreita o critério: só reabre automaticamente
-- quando esse evento NÃO existe — a única situação em que dá pra afirmar
-- com segurança que os efeitos ficaram pendentes de verdade.
--
-- Caso ainda ambíguo (documentado, não resolvido aqui): Proposal com Deal
-- vinculado, evento 'proposal.expired' já logado, mas a chamada de
-- moveDealToRenegotiation pode ter falhado DEPOIS de logar o evento e
-- ANTES de mover o Deal. Indistinguível com segurança só por SQL — decidir
-- automaticamente (reabrir OU restaurar) arriscaria mover um Deal legítimo
-- pra trás. Esta migration NUNCA decide esse caso sozinha: não reseta (o
-- evento já existe, então cai fora do critério acima) e também não tenta
-- "restaurar" nenhum valor de appliedAt por adivinhação. Fica como está;
-- vira só um candidato pra auditoria manual — ver
-- `findAmbiguousExpirationEffectsCandidates` em propostas/repository.ts,
-- que lista esses casos (sem alterar nada) para revisão humana.
--
-- Nota de honestidade sobre a cadeia completa: como a migration anterior
-- (20260902170424) já rodou com o critério mais amplo em qualquer banco
-- onde já foi aplicada, uma linha que ela já tenha resetado por engano
-- (appliedAt já NULL) deixa de bater no "IS NOT NULL" abaixo — esta
-- migration não tenta adivinhar e restaurar esse valor perdido. Auditoria
-- (2026-09-02, banco de dev): 0 Proposals EXPIRED existem hoje neste
-- banco — como em cada migration anterior desta cadeia, este UPDATE não
-- corrige nenhuma linha real aqui; é uma correção de predicado para
-- qualquer aplicação futura da cadeia completa contra um banco com
-- histórico real.
--
-- Idempotente: rodar 2x não muda nada na 2ª vez.
UPDATE "Proposal" AS p
SET "expirationEffectsAppliedAt" = NULL
WHERE p."status" = 'EXPIRED'
  AND p."expirationEffectsAppliedAt" IS NOT NULL
  AND p."updatedAt" >= (
    SELECT "finished_at"
    FROM "_prisma_migrations"
    WHERE "migration_name" = '20260902142652_add_proposal_expiration_effects_applied_at'
    ORDER BY "finished_at" ASC
    LIMIT 1
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "CommercialFlowEvent" e
    WHERE e."proposalId" = p.id
      AND e."type" = 'proposal.expired'
  );
