/**
 * Pesquisa NPS no LegisPro (Feature-054.1) no banco real, pela ponte: só
 * responde quem a pesquisa está devida, uma vez por período; o retrato do
 * produto fica na resposta; organização é a do slug (A × B).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import "../../../../../../../test/pool-limit";
import { requireTestDatabaseUrl } from "../../../../../../../test/guard-database";

requireTestDatabaseUrl();

const orgBySlug = new Map<string, string>();

vi.mock("@backend/lib/saas-legispro-bridge/platform-auth", () => ({
  platformSecretValid: () => true,
}));
vi.mock("@backend/lib/saas-legispro-bridge/organization", () => ({
  legisproOrganizationForSlug: async (_db: unknown, slug: string | null) =>
    (slug && orgBySlug.get(slug)) || null,
}));
vi.mock("@backend/lib/rate-limit-store", () => ({
  consumeSharedRateLimit: async () => ({ ok: true }),
}));

import { prisma } from "@backend/lib/prisma";
import { enableLedgerCleanup } from "@backend/lib/saas-billing/ledger-test-support";
import { answerSurvey, dueSurvey } from "@backend/lib/saas-nps/surveys";
import { GET, POST } from "./route";

const RUN = `ps${Date.now()}`;
const ME = "lp:7";
const orgIds: string[] = [];
const createdProductIds: string[] = [];
let productId = "";
let versionId = "";

beforeAll(async () => {
  let p = await prisma.saasProduct.findUnique({
    where: { key: "erp_juridico" },
  });
  if (!p) {
    p = await prisma.saasProduct.create({
      data: { key: "erp_juridico", name: `${RUN}-erp` },
    });
    createdProductIds.push(p.id);
  }
  let v = await prisma.saasOfferVersion.findFirst({
    where: { productId: p.id },
  });
  if (!v) {
    v = await prisma.saasOfferVersion.create({
      data: {
        productId: p.id,
        versionNumber: 1,
        limitsApproved: true,
        publishedAt: new Date(),
        snapshot: { packages: {}, modules: {} },
      },
    });
  }
  productId = p.id;
  versionId = v.id;
});

async function org(slug: string) {
  const o = await prisma.saasOrganization.create({
    data: { name: `org ${RUN}` },
  });
  orgIds.push(o.id);
  orgBySlug.set(slug, o.id);
  await prisma.saasOrganizationProduct.create({
    data: { organizationId: o.id, productId, offerVersionId: versionId },
  });
  return o.id;
}

const get = (slug: string, q: Record<string, string>) =>
  GET(
    new NextRequest(
      `http://lf.test/api/platform/legispro/pesquisa?${new URLSearchParams({
        tenantSlug: slug,
        ...q,
      })}`,
    ),
  );
const post = (slug: string, body: unknown) =>
  POST(
    new NextRequest(
      `http://lf.test/api/platform/legispro/pesquisa?tenantSlug=${slug}`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  );

beforeEach(() => {
  orgBySlug.clear();
});

afterAll(async () => {
  await prisma.$transaction(async (tx) => {
    await enableLedgerCleanup(tx);
    await tx.saasNpsResponse.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.saasOrganizationProduct.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await tx.saasOrganization.deleteMany({ where: { id: { in: orgIds } } });
    for (const id of createdProductIds) {
      await tx.saasOfferVersion.deleteMany({ where: { productId: id } });
      await tx.saasProduct.delete({ where: { id } });
    }
  });
});

describe("pesquisa NPS do LegisPro (054.1)", () => {
  it("conta recém-criada não recebe a pesquisa", async () => {
    await org("org-a");
    const body = await (await get("org-a", { sujeito: ME })).json();
    expect(body.survey).toBeNull();
  });

  it("devida depois de 14 dias: responde uma vez e grava o retrato", async () => {
    const a = await org("org-a");
    const later = new Date(Date.now() + 20 * 86_400_000);
    const due = await dueSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      now: later,
    });
    expect(due).toMatchObject({ kind: "NPS" });
    expect(due?.question).toMatch(/LegisPro/);

    const answer = {
      surveyId: due!.surveyId,
      periodKey: due!.periodKey,
      score: 9,
      comment: "<b>Ótimo</b>",
    };
    const r1 = await answerSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      answer,
      now: later,
    });
    expect(r1.created).toBe(true);
    const r2 = await answerSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      answer,
      now: later,
    });
    expect(r2.created).toBe(false);

    const row = await prisma.saasNpsResponse.findFirstOrThrow({
      where: { organizationId: a, userId: ME },
    });
    expect(row).toMatchObject({
      score: 9,
      kind: "NPS",
      trigger: "QUARTERLY",
      productKey: "erp_juridico",
      quarter: due!.periodKey,
      surveyId: due!.surveyId,
    });
    // Depois de responder, não aparece de novo no período.
    expect(
      await dueSurvey(prisma, {
        organizationId: a,
        productKey: "erp_juridico",
        subjectKey: ME,
        now: later,
      }),
    ).toBeNull();
  });

  it("recusa nota fora da escala e período que não é o devido", async () => {
    const a = await org("org-a");
    const later = new Date(Date.now() + 20 * 86_400_000);
    const due = (await dueSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      now: later,
    }))!;
    const ok = {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      now: later,
    };
    // Período inventado: nada grava.
    const fora = await answerSurvey(prisma, {
      ...ok,
      answer: { surveyId: due.surveyId, periodKey: "2020-Q1", score: 5 },
    });
    expect(fora.created).toBe(false);
    // Pesquisa de outro produto/inexistente: 404.
    await expect(
      answerSurvey(prisma, {
        ...ok,
        answer: { surveyId: "nao-existe", periodKey: due.periodKey, score: 5 },
      }),
    ).rejects.toThrow();
    expect(
      await prisma.saasNpsResponse.count({ where: { organizationId: a } }),
    ).toBe(0);
  });

  it("pela ponte: sujeito do Flow ou ausente é recusado; resposta validada", async () => {
    await org("org-a");
    expect((await get("org-a", { sujeito: "lf:abc" })).status).toBe(400);
    expect((await get("org-a", {})).status).toBe(400);
    expect((await get("org-zzz", { sujeito: ME })).status).toBe(404);
    const res = await post("org-a", {
      sujeito: ME,
      surveyId: "x",
      periodKey: "2026-Q4",
      score: 11,
    });
    expect(res.status).toBe(400);
    const extra = await post("org-a", {
      sujeito: ME,
      surveyId: "x",
      periodKey: "2026-Q4",
      score: 5,
      organizationId: "outra",
    });
    expect(extra.status).toBe(400);
  });

  it("A × B: a resposta fica na organização do slug", async () => {
    const a = await org("org-a");
    const b = await org("org-b");
    const later = new Date(Date.now() + 20 * 86_400_000);
    const due = (await dueSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      now: later,
    }))!;
    await answerSurvey(prisma, {
      organizationId: a,
      productKey: "erp_juridico",
      subjectKey: ME,
      answer: { surveyId: due.surveyId, periodKey: due.periodKey, score: 3 },
      now: later,
    });
    expect(
      await prisma.saasNpsResponse.count({ where: { organizationId: b } }),
    ).toBe(0);
    // Outra pessoa de outra organização continua com a pesquisa devida.
    expect(
      await dueSurvey(prisma, {
        organizationId: b,
        productKey: "erp_juridico",
        subjectKey: "lp:9",
        now: later,
      }),
    ).not.toBeNull();
  });
});
