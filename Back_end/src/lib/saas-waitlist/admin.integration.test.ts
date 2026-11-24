/**
 * Gestão da lista de espera (Feature-055.3) no banco real: aceite com versão,
 * convite em lote que só marca, conversão que nunca lança, exportação e
 * retenção que anonimiza.
 */
import { afterAll, describe, expect, it } from "vitest";
import "../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

import { prisma } from "@backend/lib/prisma";
import {
  anonymizeClosedWaitlists,
  createWaitlist,
  deleteWaitlist,
  exportEntriesTable,
  inviteBatch,
  listEntries,
  listWaitlists,
  markWaitlistSignup,
  updateWaitlist,
  waitlistCreateSchema,
  waitlistUpdateSchema,
} from "./admin";
import { subscribeToWaitlist } from "./repository";

const RUN = `wa${Date.now()}`;
const listIds: string[] = [];
let n = 0;

async function make(over: Record<string, unknown> = {}) {
  n += 1;
  const input = waitlistCreateSchema.parse({
    productKey: "erp_juridico",
    slug: `${RUN}-${n}`,
    campaign: "Lançamento",
    title: "<b>Módulo</b> novo",
    description: "Em breve",
    purpose: "Avisar do lançamento",
    consentText: "Autorizo o contato.",
    interests: ["processos", "financeiro"],
    ...over,
  });
  const { id } = await createWaitlist(prisma, input, "u1");
  listIds.push(id);
  await updateWaitlist(prisma, id, { status: "OPEN" });
  return { id, slug: input.slug };
}

async function join(slug: string, email: string, interest?: string) {
  const r = await subscribeToWaitlist(prisma, slug, {
    name: "Pessoa",
    email,
    consent: true,
    consentVersion: 1,
    ...(interest ? { interest } : {}),
  });
  expect(r.kind).toBe("ok");
}

afterAll(async () => {
  await prisma.saasWaitlistEntry.deleteMany({
    where: { waitlistId: { in: listIds } },
  });
  await prisma.saasWaitlistInviteBatch.deleteMany({
    where: { waitlistId: { in: listIds } },
  });
  await prisma.saasWaitlist.deleteMany({ where: { id: { in: listIds } } });
});

describe("gestão da lista de espera (055.3)", () => {
  it("texto puro, slug validado e sem campos extras", () => {
    const ok = waitlistCreateSchema.parse({
      productKey: "erp_juridico",
      slug: "lancamento-2027",
      campaign: "c",
      title: "<b>Módulo</b>",
      description: "d",
      purpose: "p",
      consentText: "t",
    });
    expect(ok.title).toBe("Módulo");
    expect(ok.noindex).toBe(true);
    for (const bad of [
      { slug: "Com Espaço" },
      { slug: "ab" },
      { extra: 1 },
      { productKey: "outro" },
    ]) {
      expect(
        waitlistCreateSchema.safeParse({
          productKey: "erp_juridico",
          slug: "lancamento-2027",
          campaign: "c",
          title: "t",
          description: "d",
          purpose: "p",
          consentText: "t",
          ...bad,
        }).success,
      ).toBe(false);
    }
    expect(waitlistUpdateSchema.safeParse({ slug: "outro" }).success).toBe(
      false,
    );
  });

  it("mudar o texto do aceite sobe a versão; mudar o título não", async () => {
    const { id } = await make();
    await updateWaitlist(prisma, id, { title: "Outro título" });
    expect(
      (await prisma.saasWaitlist.findUniqueOrThrow({ where: { id } }))
        .consentVersion,
    ).toBe(1);
    await updateWaitlist(prisma, id, { consentText: "Novo texto de aceite." });
    expect(
      (await prisma.saasWaitlist.findUniqueOrThrow({ where: { id } }))
        .consentVersion,
    ).toBe(2);
  });

  it("convite em lote: mais antigos primeiro, filtra interesse, só marca e não repete", async () => {
    const { id, slug } = await make();
    await join(slug, "a@exemplo.test", "processos");
    await new Promise((r) => setTimeout(r, 5));
    await join(slug, "b@exemplo.test", "financeiro");
    await new Promise((r) => setTimeout(r, 5));
    await join(slug, "c@exemplo.test", "processos");

    const r1 = await inviteBatch(prisma, id, { limit: 1 }, "u1");
    expect(r1.invited).toBe(1);
    const first = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: id, status: "INVITED" },
    });
    expect(first.emailCanonical).toBe("a@exemplo.test");
    expect(first.invitedAt).toBeInstanceOf(Date);
    expect(first.inviteBatchId).toBe(r1.batchId);

    const r2 = await inviteBatch(
      prisma,
      id,
      { limit: 10, interest: "processos" },
      "u1",
    );
    expect(r2.invited).toBe(1); // só o "c": o "a" já foi convidado, o "b" é outro interesse
    const left = await prisma.saasWaitlistEntry.count({
      where: { waitlistId: id, status: "SUBSCRIBED" },
    });
    expect(left).toBe(1);
    const r3 = await inviteBatch(
      prisma,
      id,
      { limit: 10, interest: "processos" },
      "u1",
    );
    expect(r3).toEqual({ batchId: null, invited: 0 });
  });

  it("dois convites simultâneos nunca chamam a mesma pessoa duas vezes", async () => {
    const { id, slug } = await make();
    for (let i = 0; i < 6; i++) await join(slug, `p${i}@exemplo.test`);
    const res = await Promise.all([
      inviteBatch(prisma, id, { limit: 4 }, "u1"),
      inviteBatch(prisma, id, { limit: 4 }, "u2"),
    ]);
    const total = res.reduce((s, r) => s + r.invited, 0);
    expect(total).toBeLessThanOrEqual(6);
    expect(
      await prisma.saasWaitlistEntry.count({
        where: { waitlistId: id, status: "INVITED" },
      }),
    ).toBe(total);
  });

  it("conversão: o cadastro do mesmo produto marca e nunca lança", async () => {
    const { id, slug } = await make();
    await join(slug, "Cliente.Novo@Gmail.com");
    expect(
      await markWaitlistSignup(
        prisma,
        "clientenovo@gmail.com",
        "leadforge_flow",
      ),
    ).toBe(0);
    expect(
      await markWaitlistSignup(prisma, "clientenovo@gmail.com", "erp_juridico"),
    ).toBe(1);
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: id },
    });
    expect(row.status).toBe("CONVERTED");
    // Banco indisponível/erro: devolve 0 em vez de lançar.
    const quebrado = {
      saasWaitlistEntry: {
        updateMany: async () => {
          throw new Error("falha");
        },
      },
    } as unknown as typeof prisma;
    expect(
      await markWaitlistSignup(quebrado, "x@exemplo.test", "erp_juridico"),
    ).toBe(0);
  });

  it("lista, inscritos paginados e exportação com situação em português", async () => {
    const { id, slug } = await make();
    await join(slug, "x@exemplo.test", "processos");
    const lists = await listWaitlists(prisma);
    expect(lists.find((l) => l.id === id)?.counts).toMatchObject({
      subscribed: 1,
      invited: 0,
    });
    const page = await listEntries(prisma, id, { page: 1 });
    expect(page.total).toBe(1);
    const filtered = await listEntries(prisma, id, {
      page: 1,
      status: "CONVERTED",
    });
    expect(filtered.total).toBe(0);
    const table = await exportEntriesTable(prisma, id, {});
    expect(table[0]).toContain("Situação");
    expect(table[1]).toContain("Inscrito");
  });

  it("só lista fechada pode ser excluída", async () => {
    const { id } = await make();
    await expect(deleteWaitlist(prisma, id)).rejects.toThrow();
    await updateWaitlist(prisma, id, { status: "CLOSED" });
    await deleteWaitlist(prisma, id);
    expect(
      await prisma.saasWaitlist.count({ where: { id, deletedAt: null } }),
    ).toBe(0);
  });

  it("retenção: só lista fechada há mais de 12 meses é anonimizada, uma vez", async () => {
    const velha = await make();
    const recente = await make();
    await join(velha.slug, "velha@exemplo.test", "processos");
    await join(recente.slug, "recente@exemplo.test", "processos");
    await updateWaitlist(prisma, velha.id, { status: "CLOSED" });
    await updateWaitlist(prisma, recente.id, { status: "CLOSED" });
    await prisma.saasWaitlist.update({
      where: { id: velha.id },
      data: { closedAt: new Date(Date.now() - 400 * 86_400_000) },
    });

    const r1 = await anonymizeClosedWaitlists(prisma);
    expect(r1.anonymized).toBeGreaterThanOrEqual(1);
    const row = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: velha.id },
    });
    expect(row).toMatchObject({
      name: "Anonimizado",
      email: "anonimizado",
      interest: null,
    });
    expect(row.anonymizedAt).toBeInstanceOf(Date);
    expect(row.emailCanonical).toBe(`anon:${row.id}`);
    const intacto = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: recente.id },
    });
    expect(intacto.name).toBe("Pessoa");
    const r2 = await anonymizeClosedWaitlists(prisma);
    const again = await prisma.saasWaitlistEntry.findFirstOrThrow({
      where: { waitlistId: velha.id },
    });
    expect(again.anonymizedAt?.getTime()).toBe(row.anonymizedAt?.getTime());
    expect(r2.anonymized).toBeGreaterThanOrEqual(0);
  });
});
