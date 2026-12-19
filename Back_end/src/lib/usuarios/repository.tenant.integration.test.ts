/**
 * `createUser` e o vínculo com o tenant — Postgres real, sem mock de Prisma.
 *
 * O defeito que isto cobre (auditoria F6): a conta era criada sem
 * `TenantMembership`. Quem não tem vínculo cai no tenant padrão no JWT, nunca
 * entra na equipe de um tenant (`resolveTicketTeam`) e será recusado por
 * qualquer prova de vínculo. A correção grava conta e vínculo na MESMA
 * transação.
 *
 * A falha transacional é REAL, não simulada: um tenant inexistente faz a FK de
 * `TenantMembership` recusar o segundo INSERT, depois de o primeiro (o usuário)
 * já ter sido aceito na mesma transação. Se o usuário sobrar no banco, a
 * atomicidade não existe.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- usuarios/repository.tenant.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// `usuarios/repository` importa `spaces/server`, que importa `@/auth`. Sem o
// mock o Vitest não resolve `next/server` a partir do next-auth (limitação do
// runner; nada aqui usa sessão).
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { ConflictError } from "@backend/lib/api";
import bcrypt from "bcryptjs";
import { createUser } from "./repository";
import type { CreateUserInput } from "./validation";

const sfx = randomUUID().slice(0, 8);
const TA = `usr-a-${sfx}`;
const TB = `usr-b-${sfx}`;

const criados = { emails: [] as string[], tenants: [] as string[] };

async function tenant(id: string) {
  await prisma.tenant.create({ data: { id, slug: id, name: id } });
  criados.tenants.push(id);
}

function entrada(over: Partial<CreateUserInput> = {}): CreateUserInput {
  const email = `${randomUUID()}@exemplo.test`;
  criados.emails.push(email);
  return {
    name: "Pessoa Teste",
    email,
    kind: "HUMAN",
    password: "senha-de-teste",
    role: "colaborador",
    spaces: [],
    whatsappSpaces: [],
    emailNotifications: [],
    active: true,
    ...over,
  };
}

const vinculosDe = (userId: string) =>
  prisma.tenantMembership.findMany({ where: { userId } });

afterEach(async () => {
  const emails = criados.emails.splice(0);
  const tenants = criados.tenants.splice(0);
  // Os vínculos saem em cascata com o usuário e com o tenant.
  if (emails.length) {
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
  }
  if (tenants.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
  }
});

describe("a conta nasce com vínculo, no tenant informado", () => {
  it("grava um TenantMembership ativo, no tenant certo — e em nenhum outro", async () => {
    await tenant(TA);
    await tenant(TB);

    const u = await createUser(entrada(), { tenantId: TA });

    const vinculos = await vinculosDe(u.id);
    expect(vinculos).toHaveLength(1);
    expect(vinculos[0]).toMatchObject({ tenantId: TA, active: true });
  });

  it("o papel é SEMPRE `member` — nem para `role: admin` se fabrica dono", async () => {
    await tenant(TA);

    const admin = await createUser(entrada({ role: "admin" }), {
      tenantId: TA,
    });
    const colab = await createUser(entrada(), { tenantId: TA });

    for (const u of [admin, colab]) {
      const [v] = await vinculosDe(u.id);
      expect(v.role, u.role).toBe("member");
    }
  });

  it("conta criada DESLIGADA nasce com vínculo ATIVO: reativar depois não a deixa sem tenant", async () => {
    // `User.active` barra o login. Vínculo inativo quer dizer "revogado", e uma
    // conta só desligada não foi revogada de nada.
    await tenant(TA);

    const u = await createUser(entrada({ active: false }), { tenantId: TA });

    expect(u.active).toBe(false);
    const [v] = await vinculosDe(u.id);
    expect(v.active).toBe(true);
  });

  it("criar conta não mexe nos vínculos de ninguém mais", async () => {
    await tenant(TA);
    await tenant(TB);
    const controle = await createUser(entrada(), { tenantId: TB });
    const antes = await vinculosDe(controle.id);

    await createUser(entrada(), { tenantId: TA });

    expect(await vinculosDe(controle.id)).toEqual(antes);
    expect(
      await prisma.tenantMembership.count({ where: { tenantId: TB } }),
    ).toBe(1);
  });
});

describe("falha transacional — tudo ou nada", () => {
  it("tenant inexistente: a FK recusa o vínculo e o USUÁRIO não sobra órfão", async () => {
    const dados = entrada();

    await expect(
      createUser(dados, { tenantId: `nao-existe-${sfx}` }),
    ).rejects.toThrow();

    expect(
      await prisma.user.findUnique({ where: { email: dados.email } }),
    ).toBeNull();
    expect(
      await prisma.tenantMembership.count({
        where: { tenantId: `nao-existe-${sfx}` },
      }),
    ).toBe(0);
  });

  it("tenant vazio também derruba tudo, sem cair em padrão nenhum", async () => {
    const dados = entrada();

    await expect(createUser(dados, { tenantId: "" })).rejects.toThrow();

    expect(
      await prisma.user.findUnique({ where: { email: dados.email } }),
    ).toBeNull();
  });

  it("depois de uma falha, o mesmo e-mail pode ser criado — nada ficou preso", async () => {
    await tenant(TA);
    const dados = entrada();
    await expect(
      createUser(dados, { tenantId: `nao-existe-${sfx}` }),
    ).rejects.toThrow();

    const u = await createUser(dados, { tenantId: TA });

    expect(u.email).toBe(dados.email.toLowerCase());
    expect(await vinculosDe(u.id)).toHaveLength(1);
  });
});

describe("vínculo revogado e usuário existente", () => {
  it("e-mail já cadastrado: 409, e o vínculo REVOGADO continua revogado", async () => {
    await tenant(TA);
    await tenant(TB);
    const existente = await createUser(entrada(), { tenantId: TA });
    await prisma.tenantMembership.updateMany({
      where: { userId: existente.id },
      data: { active: false },
    });
    const revogadoEm = (await vinculosDe(existente.id))[0].updatedAt;

    // Outro tenant tenta "convidar" o mesmo e-mail: não restaura, não duplica.
    const reenvio = createUser(entrada({ email: existente.email }), {
      tenantId: TB,
    });
    await expect(reenvio).rejects.toBeInstanceOf(ConflictError);

    const vinculos = await vinculosDe(existente.id);
    expect(vinculos).toHaveLength(1);
    expect(vinculos[0]).toMatchObject({ tenantId: TA, active: false });
    expect(vinculos[0].updatedAt).toEqual(revogadoEm);
  });

  it("o 409 vale também para maiúsculas: o e-mail é normalizado antes de comparar", async () => {
    await tenant(TA);
    const existente = await createUser(entrada(), { tenantId: TA });

    await expect(
      createUser(entrada({ email: existente.email.toUpperCase() }), {
        tenantId: TA,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("usuário LEGADO (sem vínculo) segue sem vínculo: criar contas não o toca", async () => {
    await tenant(TA);
    const legado = await prisma.user.create({
      data: {
        email: `${randomUUID()}@legado.test`,
        password: "x",
        name: "Legado",
      },
    });
    criados.emails.push(legado.email);

    await createUser(entrada(), { tenantId: TA });

    expect(await vinculosDe(legado.id)).toHaveLength(0);
  });
});

describe("createUser — conta de IA", () => {
  it("nasce IA, sem senha que alguém conheça, e cada uma com segredo próprio", async () => {
    await tenant(TA);
    const um = await createUser(entrada({ kind: "AI", password: undefined }), {
      tenantId: TA,
    });
    const dois = await createUser(
      entrada({ kind: "AI", password: undefined }),
      { tenantId: TA },
    );
    expect(um.kind).toBe("AI");

    const [h1, h2] = await Promise.all(
      [um.id, dois.id].map(
        async (id) =>
          (await prisma.user.findUniqueOrThrow({ where: { id } })).password ??
          "",
      ),
    );
    expect(h1).not.toBe(h2);
    for (const tentativa of ["", "senha-de-teste", "123456"]) {
      expect(await bcrypt.compare(tentativa, h1)).toBe(false);
    }
  });
});
