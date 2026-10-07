-- Cancelamento de projeto (ProjectPlan). Só colunas novas, todas nulas, e
-- dois valores novos no enum da trilha de etapas: nenhum dado existente é
-- alterado.
ALTER TYPE "ProjectPlanStageTransitionKind" ADD VALUE 'CANCEL';
ALTER TYPE "ProjectPlanStageTransitionKind" ADD VALUE 'REACTIVATE';

ALTER TABLE "ProjectPlan" ADD COLUMN "cancelledAt" TIMESTAMP(3),
ADD COLUMN "cancelReason" TEXT,
ADD COLUMN "cancelledById" TEXT;
