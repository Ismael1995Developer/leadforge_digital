-- Feature-068.2 (E1) — vigência do custo dos recursos externos.
--
-- Só ADICIONA: um enum, uma tabela, um índice único em "ExternalAddon" (alvo da
-- FK composta) e a guarda da tabela nova. Nenhuma coluna existente muda e
-- nenhum motor de custo (Bolten, Postiz) passa a ler esta tabela.
--
-- Regras garantidas no banco, não só na aplicação:
--  * a versão aponta para um recurso do MESMO tenant e espaço (FK composta);
--  * fim > início (CHECK);
--  * no máximo 1 vigência aberta por recurso (índice único parcial);
--  * nenhuma sobreposição de [effectiveFrom, effectiveTo) (trigger, sob
--    advisory lock por recurso — o mesmo lock que a aplicação usa);
--  * append-only: valor, moeda, câmbio, modo e início nunca mudam; a única
--    atualização aceita é FECHAR uma vigência aberta (effectiveTo de NULL para
--    uma data). Vigência fechada é imutável.
--
-- Backfill sem preço histórico presumido: cada recurso ganha UMA vigência
-- BASELINE que começa AGORA (UTC, como o Prisma grava). O período anterior fica
-- sem vigência — custo desconhecido na leitura, nunca zero.

-- CreateEnum
CREATE TYPE "ExternalAddonCostVersionSource" AS ENUM ('BASELINE', 'CREATE', 'EDIT');

-- CreateTable
CREATE TABLE "ExternalAddonCostVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "externalAddonId" TEXT NOT NULL,
    "costAmount" DECIMAL(12,2) NOT NULL,
    "costCurrency" VARCHAR(3) NOT NULL,
    "exchangeRateToBRL" DECIMAL(18,6) NOT NULL,
    "costBillingMode" "ExternalAddonCostBillingMode" NOT NULL,
    "capacityUnits" INTEGER,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "source" "ExternalAddonCostVersionSource" NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalAddonCostVersion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ExternalAddonCostVersion_period_check"
      CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom")
);

-- CreateIndex
CREATE INDEX "ExternalAddonCostVersion_tenantId_space_externalAddonId_eff_idx" ON "ExternalAddonCostVersion"("tenantId", "space", "externalAddonId", "effectiveFrom");

-- No máximo 1 vigência aberta por recurso (fora do schema Prisma, como em
-- LaborCostRate_open_scope_key).
CREATE UNIQUE INDEX "ExternalAddonCostVersion_open_key" ON "ExternalAddonCostVersion"("externalAddonId") WHERE "effectiveTo" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "ExternalAddon_id_tenantId_space_key" ON "ExternalAddon"("id", "tenantId", "space");

-- AddForeignKey
ALTER TABLE "ExternalAddonCostVersion" ADD CONSTRAINT "ExternalAddonCostVersion_externalAddonId_tenantId_space_fkey" FOREIGN KEY ("externalAddonId", "tenantId", "space") REFERENCES "ExternalAddon"("id", "tenantId", "space") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Guarda: append-only e sem sobreposição. A chave do advisory lock é a mesma
-- de lib/external-addons/cost-versions-repository.ts (costVersionLockKey).
CREATE FUNCTION external_addon_cost_version_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."effectiveTo" IS NOT NULL THEN
      RAISE EXCEPTION 'ExternalAddonCostVersion %: vigência fechada é imutável', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."id", NEW."tenantId", NEW."space", NEW."externalAddonId",
        NEW."costAmount", NEW."costCurrency", NEW."exchangeRateToBRL",
        NEW."costBillingMode", NEW."capacityUnits", NEW."effectiveFrom",
        NEW."source", NEW."createdById", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."tenantId", OLD."space", OLD."externalAddonId",
        OLD."costAmount", OLD."costCurrency", OLD."exchangeRateToBRL",
        OLD."costBillingMode", OLD."capacityUnits", OLD."effectiveFrom",
        OLD."source", OLD."createdById", OLD."createdAt") THEN
      RAISE EXCEPTION 'ExternalAddonCostVersion %: só o fechamento (effectiveTo) pode mudar', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- Fechar só encolhe o intervalo: não cria sobreposição.
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('external-addon-cost-version:' || NEW."externalAddonId")::bigint
  );
  IF EXISTS (
    SELECT 1
    FROM "ExternalAddonCostVersion" v
    WHERE v."externalAddonId" = NEW."externalAddonId"
      AND tsrange(v."effectiveFrom", v."effectiveTo", '[)')
          && tsrange(NEW."effectiveFrom", NEW."effectiveTo", '[)')
  ) THEN
    RAISE EXCEPTION 'ExternalAddonCostVersion: vigência sobrepõe outra do recurso %', NEW."externalAddonId"
      USING ERRCODE = 'exclusion_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER external_addon_cost_version_guard
  BEFORE INSERT OR UPDATE ON "ExternalAddonCostVersion"
  FOR EACH ROW EXECUTE FUNCTION external_addon_cost_version_guard();

-- Backfill: o custo ATUAL de cada recurso vale a partir de agora (sem passado).
INSERT INTO "ExternalAddonCostVersion" (
  "id", "tenantId", "space", "externalAddonId", "costAmount", "costCurrency",
  "exchangeRateToBRL", "costBillingMode", "capacityUnits", "effectiveFrom",
  "source"
)
SELECT
  'ecv-baseline-' || a."id", a."tenantId", a."space", a."id", a."costAmount",
  a."costCurrency", a."exchangeRateToBRL", a."costBillingMode",
  a."capacityUnits", (now() AT TIME ZONE 'UTC')::timestamp(3), 'BASELINE'
FROM "ExternalAddon" a;
