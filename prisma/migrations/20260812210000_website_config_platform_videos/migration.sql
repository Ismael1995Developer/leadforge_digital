-- Vídeos da seção "Plataforma em ação" (funil de vendas e tarefas) passam a
-- ser configuráveis pelo painel (Comercial > Website), mesmo padrão de
-- videoDemoUrl. Aditivo: default vazio preserva o comportamento atual (usa a
-- gravação local empacotada no repo).

-- AlterTable
ALTER TABLE "ProvaSocialStats" ADD COLUMN     "videoFunilUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "videoTarefasUrl" TEXT NOT NULL DEFAULT '';
