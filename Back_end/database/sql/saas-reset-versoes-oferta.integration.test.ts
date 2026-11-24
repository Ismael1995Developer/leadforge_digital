/**
 * Feature-050 — inventário e reset das versões de oferta, contra um Postgres
 * real de TESTE (`_test`/`_ci`), nunca contra dado de produção.
 *
 * O arquivo SQL é fixo no produto `erp_juridico`. Aqui ele roda sobre um
 * produto isolado (a chave é trocada no texto do SQL), para não tocar no
 * catálogo que outras suítes usam. O cenário é removido no fim.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npx vitest run Back_end/database/sql/saas-reset-versoes-oferta.integration
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import { requireTestDatabaseUrl } from "../../../test/guard-database";
import { readSqlStatements } from "./statements";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const PRODUTO = `reset_teste_${Date.now().toString(36)}`;
const noProduto = (sql: string) =>
  sql.split("'erp_juridico'").join(`'${PRODUTO}'`);

const INVENTARIO = readSqlStatements(
  join(
    process.cwd(),
    "Back_end/database/sql/saas-reset-versoes-oferta.inventario.sql",
  ),
).filter((s) => s.label !== null);

type Linha = Record<string, unknown>;

async function inventario(label: string): Promise<Linha[]> {
  const q = INVENTARIO.find((c) => c.label === label);
  if (!q) throw new Error(`Consulta ${label} não existe no arquivo.`);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.$queryRawUnsafe<Linha[]>(noProduto(q.sql));
  });
}

let productId = "";
const versao: Record<number, string> = {};
const organizacoes: string[] = [];

async function criarVersao(numero: number, publicada: boolean) {
  const v = await prisma.saasOfferVersion.create({
    data: {
      productId,
      versionNumber: numero,
      limitsApproved: publicada,
      publishedAt: publicada ? new Date(Date.UTC(2026, 10, numero)) : null,
      snapshot: { pricing: { stage: "internal_test" }, marca: numero },
    },
  });
  versao[numero] = v.id;
}

async function ligarOrganizacao(numero: number) {
  const org = await prisma.saasOrganization.create({
    data: { name: `Reset teste ${organizacoes.length + 1}` },
  });
  organizacoes.push(org.id);
  await prisma.saasOrganizationProduct.create({
    data: {
      organizationId: org.id,
      productId,
      offerVersionId: versao[numero]!,
    },
  });
  return org.id;
}

/** Liberação sem passar pela trava de autor (só para montar o cenário). */
async function liberar(
  numero: number,
  status: "released" | "withdrawn",
  effectiveFrom: Date | null = null,
) {
  const r = await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    return tx.saasOfferRelease.create({
      data: {
        productId,
        offerVersionId: versao[numero]!,
        status,
        actorUserId: "usuario-de-teste",
        reason: "Cenário do teste do reset de versões",
        effectiveFrom,
      },
    });
  });
  return r.id;
}

async function apagarLiberacao(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOfferRelease.delete({ where: { id } });
  });
}

async function desligarOrganizacao(organizationId: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOrganizationProduct.deleteMany({ where: { organizationId } });
  });
}

const APLICAR = noProduto(
  readFileSync(
    join(
      process.cwd(),
      "Back_end/database/sql/saas-reset-versoes-oferta.aplicar.sql",
    ),
    "utf8",
  ),
);
const aplicar = () => prisma.$executeRawUnsafe(APLICAR);

const versoesDoProduto = () =>
  prisma.saasOfferVersion.findMany({
    where: { productId },
    orderBy: { versionNumber: "asc" },
    select: { id: true, versionNumber: true, snapshot: true },
  });

const eventosDoReset = () =>
  prisma.commercialFlowEvent.findMany({
    where: {
      type: "saas.offer_versions_reset",
      metadata: { path: ["productKey"], equals: PRODUTO },
    },
  });

beforeAll(async () => {
  requireTestDatabaseUrl();
  const p = await prisma.saasProduct.create({
    data: { key: PRODUTO, name: "Produto do teste de reset" },
  });
  productId = p.id;
  await criarVersao(1, true);
  await criarVersao(2, true);
  await criarVersao(3, false);
  await criarVersao(4, true);
  await ligarOrganizacao(4);
  await liberar(2, "released");
  await liberar(4, "released");
});

afterAll(async () => {
  if (!productId) return;
  await prisma.commercialFlowEvent.deleteMany({
    where: {
      type: "saas.offer_versions_reset",
      metadata: { path: ["productKey"], equals: PRODUTO },
    },
  });
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasOfferRelease.deleteMany({ where: { productId } });
    await tx.saasOfferDraft.deleteMany({ where: { productId } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId } });
    await tx.saasOrganization.deleteMany({
      where: { id: { in: organizacoes } },
    });
    await tx.saasOfferVersion.deleteMany({ where: { productId } });
    await tx.saasProduct.delete({ where: { id: productId } });
  });
});

describe("Feature-050.1 — inventário (somente leitura)", () => {
  it("todas as consultas rodam em transação READ ONLY", async () => {
    expect(INVENTARIO.map((q) => q.label)).toEqual([
      "Q01",
      "Q02",
      "Q03",
      "Q04",
      "Q05",
    ]);
    for (const q of INVENTARIO) await inventario(q.label!);
  });

  it("Q01 lista as versões e marca a publicada de maior número como em vigor", async () => {
    const rows = await inventario("Q01");
    expect(rows.map((r) => [r.numero, r.emVigor])).toEqual([
      [4, true],
      [3, false],
      [2, false],
      [1, false],
    ]);
    expect(rows.find((r) => r.numero === 3)?.publicadaEm).toBeNull();
  });

  it("Q02 conta o uso por tabela e Q03 mostra a liberação que vale agora", async () => {
    const uso = await inventario("Q02");
    const v4 = uso.find((r) => r.numero === 4)!;
    expect(v4).toMatchObject({ organizacoes: 1, liberacoes: 1, cobrancas: 0 });
    expect(uso.find((r) => r.numero === 2)).toMatchObject({
      organizacoes: 0,
      liberacoes: 1,
    });
    const lib = await inventario("Q03");
    expect(lib[0]).toMatchObject({ numero: 4, status: "released" });
  });

  it("Q04 diz quem é dono das tabelas", async () => {
    const rows = await inventario("Q04");
    expect(rows.map((r) => r.tabela)).toEqual([
      "SaasOfferRelease",
      "SaasOfferVersion",
    ]);
  });

  it("Q05 libera o reset quando nenhum cliente está em versão antiga", async () => {
    const [v] = await inventario("Q05");
    expect(v).toMatchObject({
      numeroEmVigor: 4,
      versoesAntigas: 3,
      bloqueiosCliente: 0,
      liberacaoEmVersaoAntiga: false,
    });
  });

  it("Q05 aponta bloqueio com organização em versão antiga e cadastro liberado nela", async () => {
    const org = await ligarOrganizacao(2);
    const lib = await liberar(1, "released");
    const [v] = await inventario("Q05");
    expect(v).toMatchObject({
      bloqueiosCliente: 1,
      liberacaoEmVersaoAntiga: true,
    });
    // Desfaz para o próximo bloco do arquivo (reset) partir do cenário limpo.
    await desligarOrganizacao(org);
    await apagarLiberacao(lib);
  });

  it("Q05 aponta liberação agendada numa versão antiga", async () => {
    const lib = await liberar(2, "released", new Date(Date.now() + 86_400_000));
    const [v] = await inventario("Q05");
    expect(v).toMatchObject({ liberacaoEmVersaoAntiga: true });
    await apagarLiberacao(lib);
  });
});

describe("Feature-050.2 — aplicar o reset", () => {
  it("aborta sem gravar nada com organização numa versão antiga", async () => {
    const antes = await versoesDoProduto();
    const org = await ligarOrganizacao(2);
    await expect(aplicar()).rejects.toThrow(/reset_abortado.*organizacoes/);
    expect(await versoesDoProduto()).toEqual(antes);
    expect(await eventosDoReset()).toHaveLength(0);
    await desligarOrganizacao(org);
  });

  it("aborta com a liberação vigente ou agendada numa versão antiga", async () => {
    const antes = await versoesDoProduto();
    const vigente = await liberar(1, "released");
    await expect(aplicar()).rejects.toThrow(/reset_abortado.*cadastro/);
    await apagarLiberacao(vigente);

    const agendada = await liberar(
      2,
      "released",
      new Date(Date.now() + 86_400_000),
    );
    await expect(aplicar()).rejects.toThrow(/reset_abortado.*cadastro/);
    await apagarLiberacao(agendada);

    expect(await versoesDoProduto()).toEqual(antes);
  });

  it("a versão em vigor vira a 1 (mesmo id e conteúdo) e as antigas saem", async () => {
    await prisma.saasOfferDraft.create({
      data: {
        productId,
        baseVersionId: versao[2]!,
        patch: {},
        updatedByUserId: "usuario-de-teste",
      },
    });

    await aplicar();

    const depois = await versoesDoProduto();
    expect(depois).toHaveLength(1);
    expect(depois[0]).toMatchObject({ id: versao[4], versionNumber: 1 });
    expect(depois[0]!.snapshot).toMatchObject({ marca: 4 });

    // Quem estava na versão em vigor continua nela; a liberação dela fica.
    expect(
      await prisma.saasOrganizationProduct.count({
        where: { productId, offerVersionId: versao[4]! },
      }),
    ).toBe(1);
    const liberacoes = await prisma.saasOfferRelease.findMany({
      where: { productId },
    });
    expect(liberacoes.map((r) => r.offerVersionId)).toEqual([versao[4]]);
    expect(await prisma.saasOfferDraft.count({ where: { productId } })).toBe(0);

    const [evento] = await eventosDoReset();
    expect(evento?.metadata).toMatchObject({
      versaoEmVigorAntes: 4,
      numerosRemovidos: [1, 2, 3],
      versoesRemovidas: 3,
      liberacoesRemovidas: 1,
      rascunhosRemovidos: 1,
    });
  });

  it("as travas de imutabilidade voltam ligadas", async () => {
    await expect(
      prisma.saasOfferVersion.update({
        where: { id: versao[4]! },
        data: { versionNumber: 7 },
      }),
    ).rejects.toThrow(/saas_immutable/);
    await expect(
      prisma.saasOfferRelease.deleteMany({ where: { productId } }),
    ).rejects.toThrow(/saas_ledger_immutable/);
  });

  it("rodar de novo não muda nada e o inventário mostra só a versão 1", async () => {
    await aplicar();
    expect(await versoesDoProduto()).toHaveLength(1);
    expect(await eventosDoReset()).toHaveLength(1);
    const [v] = await inventario("Q05");
    expect(v).toMatchObject({
      numeroEmVigor: 1,
      versoesAntigas: 0,
      bloqueiosCliente: 0,
      liberacaoEmVersaoAntiga: false,
    });
  });
});
