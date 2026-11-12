-- Feature-028.1 — nome exibido de cada plano (Basic → Essencial etc.), único para
-- todo o sistema e definido pelo Master. Só o NOME muda: a chave interna
-- (free/plus/premium), o snapshot das ofertas e os dados gravados continuam iguais.
-- Aditiva; sem linha, vale o nome padrão.
CREATE TABLE "SaasPackageLabel" (
    "packageCode" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SaasPackageLabel_pkey" PRIMARY KEY ("packageCode"),
    CONSTRAINT "SaasPackageLabel_packageCode_check" CHECK ("packageCode" IN ('free', 'plus', 'premium'))
);
