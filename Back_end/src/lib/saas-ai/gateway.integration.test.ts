/**
 * Gateway de IA dos SaaS (Feature-027.4) em Postgres descartável. O roteador é
 * um `fetch` falso: nenhuma chamada sai para a rede.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-ai/gateway.integration.test.ts --maxWorkers=1
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import {
  bindOrganizationProduct,
  grantInitialPromotion,
  insertModule,
  insertOrganization,
  insertProduct,
  publishOfferVersion,
} from "../saas-catalog/repository";
import { AuthorizedOrganizationScope } from "../saas-catalog/scope";
import type { CatalogModule } from "../saas-catalog/types";
import { enableLedgerCleanup } from "../saas-billing/ledger-test-support";
import { runSaasAiTask } from "./gateway";
import { AI_TERMS_VERSION } from "./terms-text";
import { applyAiLedgerEntry } from "./wallet";
import { TRIAL_CLAIMS_UNTRACKED_FOR_TESTS } from "@backend/lib/saas-signup/trial-claim-store";

const KEY = "erp_juridico" as const;
const RUN = `f15-gw-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const NOW0 = new Date("2032-02-10T15:00:00.000Z");
const MODEL_ID = `${RUN}/modelo`;
const ENV = { SAAS_AI_ENABLED: "true", OPENROUTER_API_KEY: "chave-falsa" };

const mod = (key: string): CatalogModule => ({
  key,
  features: ["f"],
  write: true,
  limits: { openCases: 10 },
});
const snapshot = {
  packages: {
    free: [mod("erp.processos")],
    plus: [mod("erp.processos")],
    premium: [mod("erp.processos")],
  },
  promotion: { durationDays: 90, modules: [mod("erp.processos")] },
};

let productId = "";
let versionId = "";
let modelRowId = "";
const organizationIds: string[] = [];
let seq = 0;
const requestId = () =>
  `${RUN}-req-${(seq += 1)}`.replace(/[^A-Za-z0-9_-]/g, "");

async function purge(id: string) {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    if (organizationIds.length > 0) {
      const where = { organizationId: { in: organizationIds } };
      await tx.saasAiLedgerEntry.deleteMany({ where });
      await tx.saasAiWallet.deleteMany({ where });
      await tx.saasAiTermsAcceptance.deleteMany({ where });
    }
    await tx.saasGrantEvent.deleteMany({ where: { productId: id } });
    await tx.saasPromotionGrant.deleteMany({ where: { productId: id } });
    await tx.saasOrganizationProduct.deleteMany({ where: { productId: id } });
    if (organizationIds.length > 0) {
      await tx.saasOrganization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
    await tx.saasModule.deleteMany({ where: { productId: id } });
    await tx.saasProduct.delete({ where: { id } });
  });
}

beforeAll(async () => {
  requireTestDatabaseUrl();
  const existing = await prisma.saasProduct.findUnique({ where: { key: KEY } });
  if (existing && !existing.name.startsWith("f15")) {
    throw new Error("erp_juridico já existe fora deste teste.");
  }
  if (existing) await purge(existing.id);
  const created = await prisma.$transaction(async (tx) => {
    const product = await insertProduct(tx, { key: KEY, name: `${RUN}-erp` });
    await insertModule(tx, {
      productId: product.id,
      key: "erp.processos",
      name: "erp.processos",
    });
    const version = await publishOfferVersion(tx, {
      productId: product.id,
      versionNumber: 1,
      limitsApproved: true,
      snapshot,
      now: NOW0,
    });
    return { productId: product.id, versionId: version.id };
  });
  productId = created.productId;
  versionId = created.versionId;
  const model = await prisma.saasAiModel.create({
    data: {
      provider: "openrouter",
      modelId: MODEL_ID,
      label: "Modelo de teste",
      // R$ 1,00 e R$ 2,00 por milhão de tokens.
      inputCentsPerMTok: 100,
      outputCentsPerMTok: 200_000,
      packages: ["free", "plus", "premium"],
      active: true,
    },
  });
  modelRowId = model.id;
});

afterAll(async () => {
  await prisma.saasAiModel.deleteMany({ where: { modelId: MODEL_ID } });
  if (productId) await purge(productId);
  await prisma.$disconnect();
});

async function organization(
  suffix: string,
  opts: { terms?: boolean; credit?: number } = {},
) {
  const org = await prisma.$transaction((tx) =>
    insertOrganization(tx, `${RUN}-${suffix}`),
  );
  organizationIds.push(org.id);
  const scope = AuthorizedOrganizationScope.fromLoadedRow(org);
  await prisma.$transaction(async (tx) => {
    await bindOrganizationProduct(tx, {
      scope,
      productKey: KEY,
      offerVersionId: versionId,
    });
    await grantInitialPromotion(tx, {
      trialClaims: TRIAL_CLAIMS_UNTRACKED_FOR_TESTS,
      scope,
      productKey: KEY,
      startsAt: NOW0,
      endsAt: new Date(NOW0.getTime() + 90 * DAY),
    });
  });
  if (opts.terms ?? true) {
    await prisma.saasAiTermsAcceptance.create({
      data: {
        organizationId: org.id,
        termsVersion: AI_TERMS_VERSION,
        acceptedByUserId: "titular-teste",
      },
    });
  }
  if (opts.credit) {
    await applyAiLedgerEntry({
      organizationId: org.id,
      kind: "adjustment",
      amountCents: opts.credit,
      idempotencyKey: `${RUN}-credit-${org.id}`,
      reason: "crédito de teste",
    });
  }
  return org.id;
}

const balance = async (organizationId: string) =>
  (await prisma.saasAiWallet.findUnique({ where: { organizationId } }))
    ?.balanceCents ?? 0;

function routerReply(content: string, usage = { input: 1000, output: 500 }) {
  return vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: {
          prompt_tokens: usage.input,
          completion_tokens: usage.output,
        },
      }),
      { status: 200 },
    ),
  );
}

const run = (
  organizationId: string,
  fetchImpl: typeof fetch,
  over: Partial<Parameters<typeof runSaasAiTask>[0]> = {},
  env: Record<string, string> = ENV,
) =>
  runSaasAiTask(
    {
      organizationId,
      productKey: KEY,
      task: "resumo_publicacao",
      text: "Intimação: manifeste-se sobre o laudo em 15 dias.",
      requestId: requestId(),
      ...over,
    },
    { fetchImpl, env, now: NOW0 },
  );

describe("gateway de IA: liberação explícita", () => {
  it("desligado, sem termos ou sem saldo: recusa sem chamar o roteador", async () => {
    const orgNoTerms = await organization("sem-termos", {
      terms: false,
      credit: 5000,
    });
    const orgNoBalance = await organization("sem-saldo");
    const fetchImpl = routerReply("x");
    await expect(
      run(orgNoTerms, fetchImpl, {}, { OPENROUTER_API_KEY: "k" }),
    ).rejects.toMatchObject({ code: "DISABLED" });
    await expect(run(orgNoTerms, fetchImpl)).rejects.toMatchObject({
      code: "TERMS_REQUIRED",
    });
    await expect(run(orgNoBalance, fetchImpl)).rejects.toMatchObject({
      code: "INSUFFICIENT_BALANCE",
      status: 402,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await balance(orgNoTerms)).toBe(5000);
  });

  it("debita só o uso medido, manda as travas de privacidade e recusa repetir o identificador", async () => {
    const org = await organization("uso", { credit: 5000 });
    const fetchImpl = routerReply("- Prazo: 15 dias", {
      input: 1000,
      output: 500,
    });
    const id = requestId();
    const result = await run(org, fetchImpl, { requestId: id });
    // 1000 × 100 + 500 × 200000 = 100.100.000 micro-centavos → 101 centavos.
    expect(result).toMatchObject({
      output: "- Prazo: 15 dias",
      costCents: 101,
      balanceCents: 5000 - 101,
      model: { id: modelRowId },
    });
    expect(await balance(org)).toBe(4899);

    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body);
    expect(body.provider).toEqual({ data_collection: "deny", zdr: true });
    expect(body.model).toBe(MODEL_ID);
    // O texto nunca vai para o razão.
    const entries = await prisma.saasAiLedgerEntry.findMany({
      where: { organizationId: org },
    });
    expect(JSON.stringify(entries)).not.toContain("laudo");

    await expect(run(org, fetchImpl, { requestId: id })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await balance(org)).toBe(4899);
  });

  it("falha do roteador devolve a reserva inteira", async () => {
    const org = await organization("falha", { credit: 5000 });
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("erro", { status: 500 }));
    await expect(run(org, fetchImpl)).rejects.toMatchObject({
      code: "PROVIDER_FAILED",
    });
    expect(await balance(org)).toBe(5000);
  });

  it("cadastro: só campos conhecidos e válidos viram proposta", async () => {
    const org = await organization("cadastro", { credit: 5000 });
    const fetchImpl = routerReply(
      '{"name":"Maria Souza","state":"SP","birthDate":"03/04/1980","senha":"x"}',
      { input: 200, output: 50 },
    );
    const result = await run(org, fetchImpl, {
      task: "preencher_cadastro",
      text: "Maria Souza, de São Paulo/SP, nascida em 03/04/1980",
    });
    expect(result.cadastro).toEqual({ name: "Maria Souza", state: "SP" });
  });
});
