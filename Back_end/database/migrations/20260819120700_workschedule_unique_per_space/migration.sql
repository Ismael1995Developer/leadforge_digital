-- DropIndex
DROP INDEX "WorkSchedule_userId_key";

-- CreateIndex
CREATE UNIQUE INDEX "WorkSchedule_userId_space_key" ON "WorkSchedule"("userId", "space");

