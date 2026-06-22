import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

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

  const hash = await bcrypt.hash(password, 12);

  const user = await prisma.user.upsert({
    where: { email },
    update: { password: hash },
    create: {
      email,
      name: "Ismael Correia",
      password: hash,
      role: "admin",
    },
  });

  console.log(`✅ Usuário admin: ${user.email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
