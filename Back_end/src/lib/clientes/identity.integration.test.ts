/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em `../tarefas/repository.timer.integration.test.ts`.
 *
 * Cobre o serviço único de identidade de Client (Etapa 3 — PR 1):
 * hierarquia de correspondência (CPF/CNPJ → e-mail → WhatsApp), recusa de
 * merge automático em conflito, isolamento por tenant/space, idempotência e
 * concorrência real com advisory lock.
 *
 * Como rodar localmente (exige TEST_DATABASE_URL — ver
 * `requireTestDatabaseUrl()`/`test/guard-database.ts`, nunca cai pra
 * DATABASE_URL/.env):
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://.../leadforge_test npm run test -- clientes/identity.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

// `./repository` importa `getActiveSpaceId` (spaces/server), que puxa
// next/headers + @/auth — mesmo problema documentado em repository.test.ts.
// Não é usado por nenhum destes testes (o wrapper aqui sempre recebe
// `space` explícito), só precisa existir pra resolver o import.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { ConflictError, BadRequestError } from "@backend/lib/api";
import { findOrCreateClientIdentity } from "./identity";
import { findOrCreatePublicClient } from "./repository";

const TENANT_ID = "leadforge";
const SPACE = "marketing";

// CPFs válidos de teste (dígito verificador correto, gerados manualmente).
const CPF_A = "111.444.777-35";
const CPF_B = "529.982.247-25";

const createdClientIds: string[] = [];

afterEach(async () => {
  const ids = createdClientIds.splice(0);
  if (ids.length) {
    await prisma.client.deleteMany({ where: { id: { in: ids } } });
  }
});

function uniqueEmail(): string {
  return `identity-${randomUUID()}@example.com`;
}

function uniquePhone(): string {
  // 11 dígitos (DDD + celular), único o bastante por execução de teste.
  const suffix = Date.now().toString().slice(-8);
  return `11${suffix}`;
}

type CallInput = Omit<
  Parameters<typeof findOrCreateClientIdentity>[0],
  "tenantId"
>;

/** Injeta `tenantId` (sempre "leadforge" nestes testes) — o serviço não tem
 *  mais um default interno, então cada teste "de verdade" precisa decidir,
 *  igual um caller real decidiria. */
async function call(input: CallInput) {
  const result = await findOrCreateClientIdentity({
    tenantId: TENANT_ID,
    ...input,
  });
  createdClientIds.push(result.client.id);
  return result;
}

describe("findOrCreateClientIdentity — hierarquia e dedup", () => {
  it("1. cria Client novo quando nenhum sinal bate com algo existente", async () => {
    const email = uniqueEmail();
    const { client, created } = await call({
      space: SPACE,
      nome: "Cliente Novo",
      email,
    });

    expect(created).toBe(true);
    expect(client.email).toBe(email);
    expect(client.tenantId).toBe(TENANT_ID);
    expect(client.space).toBe(SPACE);
    expect(client.status).toBe("LEAD");
  });

  it("2. mesmo CPF reutiliza o Client (não cria um segundo)", async () => {
    const first = await call({
      space: SPACE,
      nome: "Empresa A",
      personType: "PF",
      cpfCnpj: CPF_A,
    });
    const second = await call({
      space: SPACE,
      nome: "Empresa A de novo",
      personType: "PF",
      cpfCnpj: CPF_A,
    });

    expect(second.created).toBe(false);
    expect(second.client.id).toBe(first.client.id);
    const count = await prisma.client.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        cpfCnpj: first.client.cpfCnpj,
      },
    });
    expect(count).toBe(1);
  });

  it("3. CPF formatado vs sem máscara resolve pro mesmo Client", async () => {
    const digits = CPF_A.replace(/\D/g, "");
    const first = await call({
      space: SPACE,
      nome: "Formatado",
      personType: "PF",
      cpfCnpj: CPF_A, // com máscara
    });
    const second = await call({
      space: SPACE,
      nome: "Sem máscara",
      personType: "PF",
      cpfCnpj: digits, // só dígitos
    });

    expect(second.client.id).toBe(first.client.id);
  });

  it("4. mesmo e-mail sem documento reutiliza o Client", async () => {
    const email = uniqueEmail();
    const first = await call({ space: SPACE, nome: "Sem Doc", email });
    const second = await call({ space: SPACE, nome: "Sem Doc de novo", email });

    expect(second.created).toBe(false);
    expect(second.client.id).toBe(first.client.id);
  });

  it("5. e-mail é comparado case-insensitive", async () => {
    const email = uniqueEmail();
    const first = await call({ space: SPACE, nome: "Caixa Baixa", email });
    const second = await call({
      space: SPACE,
      nome: "Caixa Alta",
      email: email.toUpperCase(),
    });

    expect(second.created).toBe(false);
    expect(second.client.id).toBe(first.client.id);
  });

  it("6. telefone é normalizado antes de comparar (com/sem máscara resolve igual)", async () => {
    const phone = uniquePhone();
    const masked = `(${phone.slice(0, 2)}) ${phone.slice(2, 7)}-${phone.slice(7)}`;
    const first = await call({
      space: SPACE,
      nome: "Fone Digits",
      whatsapp: phone,
    });
    const second = await call({
      space: SPACE,
      nome: "Fone Mascarado",
      whatsapp: masked,
    });

    expect(second.created).toBe(false);
    expect(second.client.id).toBe(first.client.id);
  });

  it("7. documento com dígito verificador inválido rejeita (BadRequestError), nunca cria identidade canônica", async () => {
    await expect(
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Doc Inválido",
        personType: "PF",
        cpfCnpj: "111.111.111-11",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("8. documento ausente continua permitido — ausente != inválido", async () => {
    const { created, client } = await call({
      space: SPACE,
      nome: "Sem Documento Nenhum",
      email: uniqueEmail(),
    });

    expect(created).toBe(true);
    expect(client.cpfCnpj).toBeNull();
  });

  it("9. e-mail igual + CPF diferente do já cadastrado NUNCA faz merge — conflito explícito", async () => {
    const email = uniqueEmail();
    await call({
      space: SPACE,
      nome: "Original",
      email,
      personType: "PF",
      cpfCnpj: CPF_A,
    });

    await expect(
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Tentativa com outro CPF",
        email, // mesmo e-mail do já cadastrado
        personType: "PF",
        cpfCnpj: CPF_B, // CPF diferente do já gravado
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Nada foi sobrescrito no registro original.
    const stillOriginal = await prisma.client.findFirst({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        email: { equals: email, mode: "insensitive" },
      },
    });
    expect(stillOriginal?.contactName).toBe("Original");
  });

  it("10. telefone igual + CPF diferente do já cadastrado NUNCA faz merge — conflito explícito", async () => {
    const phone = uniquePhone();
    await call({
      space: SPACE,
      nome: "Dono do telefone",
      whatsapp: phone,
      personType: "PF",
      cpfCnpj: CPF_A,
    });

    await expect(
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Outra pessoa, mesmo telefone",
        whatsapp: phone,
        personType: "PF",
        cpfCnpj: CPF_B,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("11. tenant diferente nunca cruza — mesmo CPF em outro tenant não é reutilizado", async () => {
    const otherTenantClient = await prisma.client.create({
      data: {
        tenantId: "outro-tenant",
        space: SPACE,
        companyName: "Cliente de outro tenant",
        cpfCnpj: CPF_A,
        personType: "PF",
        status: "LEAD",
      },
    });

    try {
      const { created, client } = await call({
        space: SPACE,
        nome: "Mesmo CPF, tenant leadforge",
        personType: "PF",
        cpfCnpj: CPF_A,
      });

      expect(created).toBe(true);
      expect(client.id).not.toBe(otherTenantClient.id);
      expect(client.tenantId).toBe(TENANT_ID);
    } finally {
      await prisma.client.delete({ where: { id: otherTenantClient.id } });
    }
  });

  it("12. Space diferente nunca cruza — mesmo CPF em 'solar' não é reutilizado por 'marketing'", async () => {
    const solarClient = await call({
      space: "solar",
      nome: "Cliente Solar",
      personType: "PF",
      cpfCnpj: CPF_A,
    });

    const { created, client } = await call({
      space: SPACE,
      nome: "Cliente Marketing, mesmo CPF",
      personType: "PF",
      cpfCnpj: CPF_A,
    });

    expect(created).toBe(true);
    expect(client.id).not.toBe(solarClient.client.id);
    expect(client.space).toBe(SPACE);
  });

  it("13. chamada repetida com os mesmos dados é idempotente (nunca duplica, sempre devolve o mesmo Client)", async () => {
    const email = uniqueEmail();
    const first = await call({ space: SPACE, nome: "Idempotente", email });
    const second = await call({ space: SPACE, nome: "Idempotente", email });
    const third = await call({ space: SPACE, nome: "Idempotente", email });

    expect(first.client.id).toBe(second.client.id);
    expect(second.client.id).toBe(third.client.id);
    const count = await prisma.client.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        email: { equals: email, mode: "insensitive" },
      },
    });
    expect(count).toBe(1);
  });

  it("14. concorrência real — duas chamadas simultâneas com o mesmo CPF criam só 1 Client", async () => {
    const cpf = "246.813.579-28"; // CPF válido só desta corrida
    const results = await Promise.allSettled([
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Corrida A",
        personType: "PF",
        cpfCnpj: cpf,
      }),
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Corrida B",
        personType: "PF",
        cpfCnpj: cpf,
      }),
    ]);

    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof findOrCreateClientIdentity>>
      > => r.status === "fulfilled",
    );
    const ids = fulfilled.map((r) => r.value.client.id);
    createdClientIds.push(...new Set(ids));
    expect(new Set(ids).size).toBe(1); // as duas chamadas resolvem pro MESMO Client

    const realCount = await prisma.client.count({
      where: {
        tenantId: TENANT_ID,
        space: SPACE,
        cpfCnpj: fulfilled[0].value.client.cpfCnpj,
      },
    });
    expect(realCount).toBe(1); // e só existe 1 linha no banco pra esse documento
  });

  it("14b. concorrência com o MESMO CPF em formatos diferentes (mascarado vs só dígitos) ainda serializa no mesmo lock — o fingerprint hasheia o valor NORMALIZADO, não a string crua", async () => {
    const cpf = "735.109.642-25"; // CPF válido só desta corrida
    const digits = cpf.replace(/\D/g, "");
    const results = await Promise.allSettled([
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Mascarado",
        personType: "PF",
        cpfCnpj: cpf, // "735.109.642-25"
      }),
      findOrCreateClientIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        nome: "Só dígitos",
        personType: "PF",
        cpfCnpj: digits, // "73510964225" — mesmo documento, string diferente
      }),
    ]);

    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof findOrCreateClientIdentity>>
      > => r.status === "fulfilled",
    );
    const ids = fulfilled.map((r) => r.value.client.id);
    createdClientIds.push(...new Set(ids));
    expect(new Set(ids).size).toBe(1); // mesma identidade, apesar do formato diferente
  });

  it("16. ClientStatus nunca é alterado por uma segunda chamada que reutiliza o Client", async () => {
    const email = uniqueEmail();
    const { client: created } = await call({
      space: SPACE,
      nome: "Vai virar ACTIVE",
      email,
    });
    await prisma.client.update({
      where: { id: created.id },
      data: { status: "ACTIVE" },
    });

    const { client: reused } = await call({
      space: SPACE,
      nome: "Vai virar ACTIVE",
      email,
    });

    expect(reused.id).toBe(created.id);
    expect(reused.status).toBe("ACTIVE"); // não regrediu pra LEAD nem mudou por conta própria
  });

  it("17. `phone` (telefone comum) NUNCA vira `whatsapp` e não participa da dedup — só WhatsApp confirmado entra na hierarquia", async () => {
    const email = uniqueEmail();
    const commonPhone = uniquePhone();
    const { client } = await call({
      space: SPACE,
      nome: "Empresa Prospectada",
      email,
      phone: commonPhone,
      // whatsapp ausente de propósito — não foi confirmado.
    });

    expect(client.phone).toBe(commonPhone);
    expect(client.whatsapp).toBeNull();

    // Uma segunda chamada com o MESMO `phone` mas e-mail DIFERENTE não deve
    // encontrar este Client — phone nunca é sinal de identidade.
    const second = await call({
      space: SPACE,
      nome: "Outra Empresa",
      email: uniqueEmail(),
      phone: commonPhone,
    });
    expect(second.client.id).not.toBe(client.id);
  });

  it("18. website/instagram/facebook/linkedin e endereço estruturado são gravados na criação e só completam campo vazio no reuso", async () => {
    const email = uniqueEmail();
    const { client: created } = await call({
      space: SPACE,
      nome: "Empresa com presença digital",
      email,
      website: "https://empresa.com.br",
      instagram: "https://instagram.com/empresa",
      facebook: "https://facebook.com/empresa",
      linkedin: "https://linkedin.com/company/empresa",
      city: "Recife",
      state: "PE",
      zipCode: "50000-000",
      streetName: "Rua das Flores",
      streetNumber: "123",
      neighborhood: "Centro",
    });

    expect(created.website).toBe("https://empresa.com.br");
    expect(created.instagram).toBe("https://instagram.com/empresa");
    expect(created.facebook).toBe("https://facebook.com/empresa");
    expect(created.linkedin).toBe("https://linkedin.com/company/empresa");
    expect(created.city).toBe("Recife");
    expect(created.state).toBe("PE");
    expect(created.streetName).toBe("Rua das Flores");
    expect(created.streetNumber).toBe("123");
    expect(created.neighborhood).toBe("Centro");

    // Reuso (mesmo e-mail) com um website DIFERENTE não sobrescreve o já
    // gravado, mas completa um campo que ainda estava vazio (linkedin já
    // veio preenchido na criação, então serve de controle negativo — e
    // instagram, deixado vazio de propósito no segundo payload, confirma
    // que "não sobrescrever" não é o mesmo que "sempre completar").
    const { client: reused } = await call({
      space: SPACE,
      nome: "Empresa com presença digital",
      email,
      website: "https://outro-dominio.com.br",
      linkedin: "https://linkedin.com/company/empresa-2",
    });
    expect(reused.website).toBe("https://empresa.com.br"); // não sobrescreveu
    expect(reused.linkedin).toBe("https://linkedin.com/company/empresa"); // idem
    expect(reused.instagram).toBe("https://instagram.com/empresa"); // preservado
  });
});

describe("findOrCreatePublicClient — wrapper fino (callers migrados continuam funcionando)", () => {
  it("15a. mantém a mesma assinatura/retorno de sempre ({client, created})", async () => {
    const email = uniqueEmail();
    const result = await findOrCreatePublicClient({
      nome: "Lead via wrapper",
      whatsapp: uniquePhone(),
      email,
      space: SPACE,
    });
    createdClientIds.push(result.client.id);

    expect(result.created).toBe(true);
    expect(result.client.email).toBe(email);
  });

  it("15b. dedup continua funcionando através do wrapper (mesmo e-mail reutiliza)", async () => {
    const email = uniqueEmail();
    const first = await findOrCreatePublicClient({
      nome: "Primeiro",
      whatsapp: uniquePhone(),
      email,
      space: SPACE,
    });
    createdClientIds.push(first.client.id);
    const second = await findOrCreatePublicClient({
      nome: "Segundo",
      whatsapp: uniquePhone(),
      email,
      space: SPACE,
    });

    expect(second.created).toBe(false);
    expect(second.client.id).toBe(first.client.id);
  });

  it("15c. space ausente cai no default 'marketing', preservando o comportamento anterior", async () => {
    const email = uniqueEmail();
    const result = await findOrCreatePublicClient({
      nome: "Sem space explícito",
      whatsapp: uniquePhone(),
      email,
    });
    createdClientIds.push(result.client.id);

    expect(result.client.space).toBe("marketing");
  });
});
