/**
 * Teste de INTEGRAÇÃO contra o Postgres real — mesma exceção documentada em
 * `clientes/identity.integration.test.ts`.
 *
 * Cobre `findOrCreateContactIdentity` (vinculação automática
 * negócio↔contato por WhatsApp): normalização de telefone (só dígitos, o
 * formato real de `CrmContact.whatsapp`), reuso quando compatível, criação
 * quando não há correspondência segura, recusa de merge quando o telefone já
 * pertence a outra empresa (ou a mais de um contato), isolamento por
 * tenant/space e concorrência real com advisory lock.
 *
 * Como rodar localmente (exige TEST_DATABASE_URL):
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- crm/contacts/identity.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../../test/guard-database";

requireTestDatabaseUrl();

// `./repository` (via toCrmContactDTO) não puxa sessão, mas o módulo de
// prisma/observabilidade do projeto carrega @/auth transitivamente em
// alguns caminhos de import — mesmo cuidado defensivo dos demais testes de
// identidade.
vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { findOrCreateContactIdentity } from "./identity";

const TENANT_ID = "leadforge";
const SPACE = "marketing";
const OUTRO_TENANT = `outro-${randomUUID().slice(0, 8)}`;
const OUTRO_SPACE = "solar";

const createdContactIds: string[] = [];
const createdClientIds: string[] = [];

afterEach(async () => {
  const contacts = createdContactIds.splice(0);
  if (contacts.length) {
    await prisma.crmContact.deleteMany({ where: { id: { in: contacts } } });
  }
  const clients = createdClientIds.splice(0);
  if (clients.length) {
    await prisma.client.deleteMany({ where: { id: { in: clients } } });
  }
});

/** 11 dígitos (DDD + celular), único o bastante por execução de teste. */
function uniquePhone(): string {
  const suffix =
    Date.now().toString().slice(-8) + Math.floor(Math.random() * 90 + 10);
  return `11${suffix}`.slice(0, 11);
}

async function criarClient(nome: string, tenantId = TENANT_ID) {
  const c = await prisma.client.create({
    data: { tenantId, space: SPACE, companyName: nome, status: "LEAD" },
  });
  createdClientIds.push(c.id);
  return c.id;
}

type CallInput = Omit<
  Parameters<typeof findOrCreateContactIdentity>[0],
  "tenantId"
>;

/** Wrapper pro caso normal (telefone sempre presente nestes testes) — `null`
 *  só existe pra "telefone ausente" (caso 1), testado direto na função, sem
 *  passar por aqui. Devolver o tipo NÃO nulo evita `!` espalhado pelo
 *  arquivo inteiro. */
async function call(
  input: CallInput,
): Promise<
  NonNullable<Awaited<ReturnType<typeof findOrCreateContactIdentity>>>
> {
  const result = await findOrCreateContactIdentity({
    tenantId: TENANT_ID,
    ...input,
  });
  if (!result)
    throw new Error("Esperava um resultado — telefone válido foi informado.");
  createdContactIds.push(result.contact.id);
  return result;
}

describe("findOrCreateContactIdentity", () => {
  it("1. telefone ausente/sem dígito devolve null — nada é criado", async () => {
    const result = await findOrCreateContactIdentity({
      tenantId: TENANT_ID,
      space: SPACE,
      whatsapp: "   ",
    });
    expect(result).toBeNull();
  });

  it("2. cria contato novo quando nenhum existente compartilha o telefone", async () => {
    const phone = uniquePhone();
    const result = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Novo Contato",
    });

    expect(result).not.toBeNull();
    expect(result!.created).toBe(true);
    expect(result!.conflict).toBe(false);
    expect(result!.contact.whatsapp).toBe(phone); // só dígitos, sem máscara
    expect(result!.contact.name).toBe("Novo Contato");
    expect(result!.contact.tenantId).toBe(TENANT_ID);
    expect(result!.contact.space).toBe(SPACE);
  });

  it("3. telefone com máscara normaliza pro mesmo dígitos já gravado manualmente", async () => {
    const phone = uniquePhone();
    const manual = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Cadastrado na tela",
        whatsapp: phone,
      },
    });
    createdContactIds.push(manual.id);

    const masked = `(${phone.slice(0, 2)}) ${phone.slice(2, 7)}-${phone.slice(7)}`;
    const result = await call({
      space: SPACE,
      whatsapp: masked,
      name: "Não deveria usar este nome",
    });

    expect(result!.created).toBe(false);
    expect(result!.conflict).toBe(false);
    expect(result!.contact.id).toBe(manual.id);
    expect(result!.contact.name).toBe("Cadastrado na tela"); // nunca sobrescreve
  });

  it("4. reutiliza quando nenhum lado declara empresa (clientId ausente dos dois)", async () => {
    const phone = uniquePhone();
    const first = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Primeira vez",
    });
    const second = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Segunda vez",
    });

    expect(second.created).toBe(false);
    expect(second.conflict).toBe(false);
    expect(second.contact.id).toBe(first!.contact.id);
    const total = await prisma.crmContact.count({
      where: { tenantId: TENANT_ID, space: SPACE, whatsapp: phone },
    });
    expect(total).toBe(1);
  });

  it("5. reutiliza quando o caller não informa empresa, mesmo o contato já tendo uma", async () => {
    const clienteId = await criarClient("Empresa Já Vinculada");
    const phone = uniquePhone();
    const first = await call({
      space: SPACE,
      whatsapp: phone,
      clientId: clienteId,
    });
    const second = await call({ space: SPACE, whatsapp: phone }); // sem clientId

    expect(second.created).toBe(false);
    expect(second.conflict).toBe(false);
    expect(second.contact.id).toBe(first!.contact.id);
  });

  it("6. reutiliza quando o caller informa a MESMA empresa já vinculada", async () => {
    const clienteId = await criarClient("Empresa Consistente");
    const phone = uniquePhone();
    const first = await call({
      space: SPACE,
      whatsapp: phone,
      clientId: clienteId,
    });
    const second = await call({
      space: SPACE,
      whatsapp: phone,
      clientId: clienteId,
    });

    expect(second.created).toBe(false);
    expect(second.contact.id).toBe(first!.contact.id);
  });

  it("7. CONFLITO: telefone já pertence a contato de OUTRA empresa — nunca reutiliza, cria um novo", async () => {
    const empresaA = await criarClient("Empresa A");
    const empresaB = await criarClient("Empresa B");
    const phone = uniquePhone();

    const first = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Contato da Empresa A",
      clientId: empresaA,
    });
    const second = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Contato da Empresa B",
      clientId: empresaB,
    });

    expect(second.created).toBe(true);
    expect(second.conflict).toBe(true);
    expect(second.contact.id).not.toBe(first!.contact.id); // NUNCA o mesmo registro
    expect(second.contact.clientId).toBe(empresaB); // o novo pertence à empresa certa
    expect(second.contact.name).toBe("Contato da Empresa B");

    // O contato da Empresa A continua intocado — nada foi sobrescrito nele.
    const original = await prisma.crmContact.findUniqueOrThrow({
      where: { id: first!.contact.id },
    });
    expect(original.clientId).toBe(empresaA);
    expect(original.name).toBe("Contato da Empresa A");

    // Duas linhas de verdade, nunca uma mesclada com a outra.
    const total = await prisma.crmContact.count({
      where: { tenantId: TENANT_ID, space: SPACE, whatsapp: phone },
    });
    expect(total).toBe(2);
  });

  it("8. CONFLITO: mais de um contato pré-existente já compartilha o telefone (duplicata antiga) — cria um terceiro, nunca escolhe um dos dois", async () => {
    const phone = uniquePhone();
    const a = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Duplicata 1",
        whatsapp: phone,
      },
    });
    const b = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Duplicata 2",
        whatsapp: phone,
      },
    });
    createdContactIds.push(a.id, b.id);

    const result = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Terceira tentativa",
    });

    expect(result!.created).toBe(true);
    expect(result!.conflict).toBe(true);
    expect([a.id, b.id]).not.toContain(result!.contact.id);
  });

  it("9. nome ausente cria contato com fallback legível a partir do telefone", async () => {
    const phone = uniquePhone();
    const result = await call({ space: SPACE, whatsapp: phone });

    // O fallback é mascarado (`maskPhone`) pra legibilidade — comparar só
    // os dígitos, nunca o telefone em claro sem formatação nenhuma.
    expect(result!.contact.name.replace(/\D/g, "")).toBe(phone);
    expect(result!.contact.name).not.toBe("");
  });

  it("10. isolamento por SPACE — mesmo telefone em outro espaço não cruza", async () => {
    const phone = uniquePhone();
    const doEspacoA = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Espaço A",
    });
    const doEspacoB = await call({
      space: OUTRO_SPACE,
      whatsapp: phone,
      name: "Espaço B",
    });

    expect(doEspacoB.created).toBe(true);
    expect(doEspacoB.conflict).toBe(false); // não é conflito: é outro escopo, não a mesma pessoa disputada
    expect(doEspacoB.contact.id).not.toBe(doEspacoA!.contact.id);
    expect(doEspacoB.contact.space).toBe(OUTRO_SPACE);
  });

  it("11. isolamento por TENANT — mesmo telefone em outro tenant nunca é reutilizado", async () => {
    const phone = uniquePhone();
    const outro = await prisma.crmContact.create({
      data: {
        tenantId: OUTRO_TENANT,
        space: SPACE,
        name: "De outro tenant",
        whatsapp: phone,
      },
    });
    createdContactIds.push(outro.id);

    const result = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Do leadforge",
    });

    expect(result!.created).toBe(true);
    expect(result!.contact.id).not.toBe(outro.id);
    expect(result!.contact.tenantId).toBe(TENANT_ID);
  });

  it("12. contato com deletedAt (arquivado) não é reutilizado — cria um novo", async () => {
    const phone = uniquePhone();
    const arquivado = await prisma.crmContact.create({
      data: {
        tenantId: TENANT_ID,
        space: SPACE,
        name: "Arquivado",
        whatsapp: phone,
        deletedAt: new Date(),
      },
    });
    createdContactIds.push(arquivado.id);

    const result = await call({
      space: SPACE,
      whatsapp: phone,
      name: "Reaberto",
    });

    expect(result!.created).toBe(true);
    expect(result!.conflict).toBe(false); // não conta como candidato ambíguo
    expect(result!.contact.id).not.toBe(arquivado.id);
  });

  it("13. concorrência real — duas chamadas simultâneas com o mesmo telefone novo criam só 1 contato", async () => {
    const phone = uniquePhone();
    const results = await Promise.allSettled([
      findOrCreateContactIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        whatsapp: phone,
        name: "Corrida A",
      }),
      findOrCreateContactIdentity({
        tenantId: TENANT_ID,
        space: SPACE,
        whatsapp: phone,
        name: "Corrida B",
      }),
    ]);

    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const fulfilled = results.filter(
      (
        r,
      ): r is PromiseFulfilledResult<
        Awaited<ReturnType<typeof findOrCreateContactIdentity>>
      > => r.status === "fulfilled",
    );
    const ids = fulfilled.map((r) => r.value!.contact.id);
    createdContactIds.push(...new Set(ids));

    expect(new Set(ids).size).toBe(1); // as duas chamadas convergem pro MESMO contato
    const createdCount = fulfilled.filter((r) => r.value!.created).length;
    expect(createdCount).toBe(1); // só uma das duas de fato criou a linha

    const total = await prisma.crmContact.count({
      where: { tenantId: TENANT_ID, space: SPACE, whatsapp: phone },
    });
    expect(total).toBe(1);
  });

  it("14. concorrência real — 5 chamadas simultâneas, mesmo telefone, nunca duplica", async () => {
    const phone = uniquePhone();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        findOrCreateContactIdentity({
          tenantId: TENANT_ID,
          space: SPACE,
          whatsapp: phone,
          name: `Corrida ${i}`,
        }),
      ),
    );
    const ids = results.map((r) => r!.contact.id);
    createdContactIds.push(...new Set(ids));

    expect(new Set(ids).size).toBe(1);
    expect(results.filter((r) => r!.created).length).toBe(1);
  });
});
