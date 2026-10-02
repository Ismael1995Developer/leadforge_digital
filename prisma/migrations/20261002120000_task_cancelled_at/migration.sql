-- Data de cancelamento da tarefa ("canceladas no período" nos relatórios):
-- aditiva e nulável — tarefas já canceladas ficam sem data, e o relatório
-- usa `updatedAt` para elas.
-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "cancelledAt" TIMESTAMP(3);
