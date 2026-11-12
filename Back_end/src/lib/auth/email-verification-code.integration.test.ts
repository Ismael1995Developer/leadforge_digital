import { randomUUID } from "crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import {
  CODE_MAX_ATTEMPTS,
  CODE_MAX_PER_HOUR,
  consumeEmailVerificationCode,
  createEmailVerificationCode,
  hashVerificationCode,
} from "./email-verification-code";
import {
  consumeEmailVerificationToken,
  createEmailVerificationToken,
} from "./email-verification";

const ids: string[] = [];
const emails: string[] = [];
const previousSecret = process.env.AUTH_SECRET;

beforeAll(() => {
  process.env.AUTH_SECRET ||= "segredo-de-teste-do-codigo-de-email";
});

afterAll(() => {
  if (previousSecret === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = previousSecret;
});

afterEach(async () => {
  await prisma.client.deleteMany({
    where: { email: { in: emails.splice(0) } },
  });
  await prisma.emailVerificationCode.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.saasSignupDraft.deleteMany({ where: { userId: { in: ids } } });
  await prisma.userActivityEvent.deleteMany({
    where: { userId: { in: ids } },
  });
  await prisma.user.deleteMany({ where: { id: { in: ids.splice(0) } } });
});

async function signupUser(withDraft = true) {
  const email = `${randomUUID()}@codigo.test`;
  const user = await prisma.user.create({
    data: {
      email,
      password: "x",
      name: "Cadastro",
      role: "colaborador",
      emailVerifiedAt: null,
      ...(withDraft
        ? {
            signupDraft: {
              create: {
                organizationName: "Escritório Teste",
                productKey: "leadforge_flow",
                contactName: "Maria da Silva",
                personType: "PF",
                cpfCnpj: "52998224725",
                phone: "51999990000",
                zipCode: "90010000",
                streetName: "Rua das Flores",
                streetNumber: "100",
                neighborhood: "Centro",
                city: "Porto Alegre",
                state: "RS",
              },
            },
          }
        : {}),
    },
  });
  ids.push(user.id);
  emails.push(email);
  return { user, email };
}

describe("confirmação de e-mail por código", () => {
  it("grava só o HMAC; o código certo confirma uma vez e cria o cliente da agência", async () => {
    const { user, email } = await signupUser();
    const code = (await createEmailVerificationCode(user.id))!;
    const row = await prisma.emailVerificationCode.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(row.codeHash).toBe(hashVerificationCode(code, user.id));
    expect(row.codeHash).not.toContain(code);

    expect(await consumeEmailVerificationCode(email.toUpperCase(), code)).toBe(
      true,
    );
    // uso único
    expect(await consumeEmailVerificationCode(email, code)).toBe(false);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.emailVerifiedAt).not.toBeNull();

    const client = await prisma.client.findFirstOrThrow({
      where: { email, tenantId: "leadforge", space: "marketing" },
    });
    expect(client).toMatchObject({
      companyName: "Escritório Teste",
      contactName: "Maria da Silva",
      personType: "PF",
      cpfCnpj: "52998224725",
      phone: "51999990000",
      zipCode: "90010000",
      streetName: "Rua das Flores",
      streetNumber: "100",
      neighborhood: "Centro",
      city: "Porto Alegre",
      state: "RS",
      status: "LEAD",
    });
  });

  it("código errado conta tentativa e, esgotadas, o certo deixa de valer", async () => {
    const { user, email } = await signupUser();
    const code = (await createEmailVerificationCode(user.id))!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
      expect(await consumeEmailVerificationCode(email, wrong)).toBe(false);
    }
    expect(await consumeEmailVerificationCode(email, code)).toBe(false);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .emailVerifiedAt,
    ).toBeNull();
    expect(await prisma.client.count({ where: { email } })).toBe(0);
  });

  it("código vencido é recusado; conta inexistente e formato inválido também", async () => {
    const { user, email } = await signupUser();
    const past = new Date(Date.now() - 16 * 60 * 1000);
    const code = (await createEmailVerificationCode(user.id, past))!;
    expect(await consumeEmailVerificationCode(email, code)).toBe(false);
    expect(
      await consumeEmailVerificationCode("ninguem@codigo.test", "123456"),
    ).toBe(false);
    expect(await consumeEmailVerificationCode(email, "12ab")).toBe(false);
  });

  it("emitir um novo invalida o anterior e há limite de emissões por hora", async () => {
    const { user, email } = await signupUser();
    const first = (await createEmailVerificationCode(user.id))!;
    const second = (await createEmailVerificationCode(user.id))!;
    expect(await consumeEmailVerificationCode(email, first)).toBe(false);
    // 3ª emissão passa, a 4ª é barrada
    expect(await createEmailVerificationCode(user.id)).not.toBeNull();
    expect(CODE_MAX_PER_HOUR).toBe(3);
    expect(await createEmailVerificationCode(user.id)).toBeNull();
    void second;
  });

  it("confirmar pelo código invalida o link pendente (e vice-versa o cliente nasce uma vez)", async () => {
    const { user, email } = await signupUser();
    const token = await createEmailVerificationToken(user.id);
    const code = (await createEmailVerificationCode(user.id))!;
    expect(await consumeEmailVerificationCode(email, code)).toBe(true);
    expect(await consumeEmailVerificationToken(token)).toBe(false);
    expect(await prisma.client.count({ where: { email } })).toBe(1);
  });

  it("confirmar pelo LINK também cria o cliente da agência", async () => {
    const { user, email } = await signupUser();
    const token = await createEmailVerificationToken(user.id);
    expect(await consumeEmailVerificationToken(token)).toBe(true);
    const client = await prisma.client.findFirstOrThrow({ where: { email } });
    expect(client.cpfCnpj).toBe("52998224725");
  });

  it("cliente já existente só é completado, nunca sobrescrito", async () => {
    const { user, email } = await signupUser();
    await prisma.client.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        companyName: "Nome já cadastrado pela agência",
        email,
        phone: "11911112222",
        status: "ACTIVE",
      },
    });
    const code = (await createEmailVerificationCode(user.id))!;
    expect(await consumeEmailVerificationCode(email, code)).toBe(true);
    const clients = await prisma.client.findMany({ where: { email } });
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({
      companyName: "Nome já cadastrado pela agência",
      phone: "11911112222", // não sobrescreveu
      status: "ACTIVE",
      cpfCnpj: "52998224725", // completou o vazio
      city: "Porto Alegre",
    });
  });

  it("cadastro antigo sem dados cadastrais confirma o e-mail sem criar cliente", async () => {
    const { user, email } = await signupUser(false);
    const code = (await createEmailVerificationCode(user.id))!;
    expect(await consumeEmailVerificationCode(email, code)).toBe(true);
    expect(await prisma.client.count({ where: { email } })).toBe(0);
  });
});
