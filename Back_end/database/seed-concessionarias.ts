/**
 * Popula as concessionárias (RS/SC/SP) usadas no módulo de Projetos de
 * Engenharia (espaço solar). Fonte única: Back_end/src/lib/projetos/config.ts.
 * Idempotente (upsert por tenantId+sigla).
 * Rodar: npx tsx Back_end/database/seed-concessionarias.ts   (ou npm run db:seed-concessionarias)
 */
import { PrismaClient } from "@prisma/client";
import { CONCESSIONARIAS } from "@backend/lib/projetos/config";

const prisma = new PrismaClient();
const TENANT = "leadforge";

async function main() {
  let count = 0;
  for (const c of CONCESSIONARIAS) {
    await prisma.concessionaria.upsert({
      where: { tenantId_sigla: { tenantId: TENANT, sigla: c.sigla } },
      update: { uf: c.uf, nome: c.nome, tipo: c.tipo },
      create: {
        tenantId: TENANT,
        uf: c.uf,
        sigla: c.sigla,
        nome: c.nome,
        tipo: c.tipo,
      },
    });
    count++;
  }
  console.log(`✔ ${count} concessionárias sincronizadas (RS/SC/SP).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
