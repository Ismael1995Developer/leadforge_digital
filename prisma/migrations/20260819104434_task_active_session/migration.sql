-- CreateTable
CREATE TABLE "TaskActiveSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "executor" "TimeExecutor" NOT NULL DEFAULT 'HUMAN',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskActiveSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaskActiveSession_taskId_key" ON "TaskActiveSession"("taskId");

-- CreateIndex
CREATE INDEX "TaskActiveSession_tenantId_space_idx" ON "TaskActiveSession"("tenantId", "space");

-- CreateIndex
CREATE INDEX "TaskActiveSession_userId_executor_idx" ON "TaskActiveSession"("userId", "executor");

-- AddForeignKey
ALTER TABLE "TaskActiveSession" ADD CONSTRAINT "TaskActiveSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskActiveSession" ADD CONSTRAINT "TaskActiveSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

