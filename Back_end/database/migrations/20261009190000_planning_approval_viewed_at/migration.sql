-- Aprovação do planejamento: quando o Client abriu o link pela primeira vez.
-- Aditiva e nulável: linhas existentes ficam "ainda não abriu".
ALTER TABLE "ProjectPlanningApproval" ADD COLUMN "viewedAt" TIMESTAMP(3);
