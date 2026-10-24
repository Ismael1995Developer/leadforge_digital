import { PrismaClient } from "@prisma/client";
import { getDefaultTenantId } from "@backend/lib/tenant/default";
import { seedAdmin } from "./seed-admin";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.ADMIN_EMAIL ?? "ismael1995internacional@gmail.com";
  const password = process.env.ADMIN_PASSWORD;

  if (!password) {
    throw new Error(
      "ADMIN_PASSWORD é obrigatório.\n" +
        "Execute: $env:ADMIN_PASSWORD='sua_senha'; npx prisma db seed",
    );
  }

  // Tenant do vínculo: o padrão da instalação. `DEFAULT_TENANT_ID` definido e em
  // branco derruba o seed aqui — nenhum outro tenant é escolhido no lugar.
  const tenantId = getDefaultTenantId();

  const r = await seedAdmin(prisma, { email, password, tenantId });

  console.log(`✅ Usuário admin: ${r.email}`);
  console.log(
    r.created
      ? `   Conta criada e vinculada ao tenant "${tenantId}" como ${r.membership}.`
      : "   Conta já existia: só a senha foi trocada. Nenhum vínculo foi criado nem alterado.",
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
