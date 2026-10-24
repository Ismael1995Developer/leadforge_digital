/**
 * Conversão de lead de Prospecção em Aquisição Digital — Postgres real.
 *
 * O que só aparece com banco: o negócio muda de funil e de etapa de verdade
 * (sob o lock do Deal), o pacote e o valor são gravados pelo servidor, repetir
 * a ação não duplica nada e o ciclo de vida NÃO adota o negócio até o teste
 * começar (nada é cobrado nem enviado).
 */

import { randomUUID } from "crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn().mockResolvedValue("marketing"),
    getActiveSpace: vi.fn().mockResolvedValue({ id: "marketing" }),
  };
});
vi.mock("@backend/lib/tenant/context", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/tenant/context")>();
  return {
    ...actual,
    getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
  };
});

import { prisma } from "@backend/lib/prisma";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@backend/lib/api";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { findUniqueActiveStageBySlug } from "@backend/lib/crm/pipelines/repository";
import {
  lifecycleDealsByClient,
  resolveLifecyclePipeline,
} from "@backend/lib/ciclo-vida/repository";
import { LIFECYCLE_PIPELINE_STAGES } from "@backend/lib/ciclo-vida/types";
import { convertDealToAcquisition } from "./acquisition-conversion";

// Cada teste aqui monta cliente, negócio e faturas e roda reconciliações
// que se serializam por advisory lock; no runner do CI (mais lento, banco
// compartilhado) o limite padrão de 5 s estourava sem que a lógica fosse
// avaliada. O teto é folga de infraestrutura, não tolerância de lentidão.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TENANT = "leadforge";
const SPACE = "marketing";

const created = {
  clientIds: [] as string[],
  dealIds: [] as string[],
  packageIds: [] as string[],
};
let prospectingStageId = "";
let prospectingPipelineId = "";

beforeAll(async () => {
  requireTestDatabaseUrl();
  // Base fresca: garante "Aquisição Digital" com as etapas do ciclo.
  const checkout = await findUniqueActiveStageBySlug(
    TENANT,
    SPACE,
    "checkout_iniciado",
  );
  const adPipelineId =
    checkout?.pipelineId ??
    (
      await prisma.pipeline.create({
        data: {
          tenantId: TENANT,
          space: SPACE,
          name: "Aquisição Digital",
          isDefault: false,
          order: 99,
        },
      })
    ).id;
  for (const stage of LIFECYCLE_PIPELINE_STAGES) {
    const exists = await prisma.pipelineStage.findFirst({
      where: { pipelineId: adPipelineId, slug: stage.slug },
    });
    if (!exists) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId: adPipelineId,
          name: stage.name,
          slug: stage.slug,
          category: stage.category,
          order: stage.order,
        },
      });
    }
  }

  // Um funil de Prospecção qualquer, com uma etapa aberta.
  const existing = await prisma.pipelineStage.findFirst({
    where: {
      pipeline: { tenantId: TENANT, space: SPACE, NOT: { id: adPipelineId } },
      category: { notIn: ["WON", "LOST"] },
      active: true,
    },
    select: { id: true, pipelineId: true },
  });
  if (existing) {
    prospectingStageId = existing.id;
    prospectingPipelineId = existing.pipelineId;
  } else {
    const pipeline = await prisma.pipeline.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        name: `Prospecção teste ${randomUUID().slice(0, 6)}`,
        isDefault: false,
        order: 98,
      },
    });
    const stage = await prisma.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: "Novo lead",
        slug: `novo_lead_${randomUUID().slice(0, 6)}`,
        category: "NEGOTIATION",
        order: 0,
      },
    });
    prospectingStageId = stage.id;
    prospectingPipelineId = pipeline.id;
  }
});

afterEach(async () => {
  const { clientIds, dealIds, packageIds } = created;
  await prisma.commercialFlowEvent.deleteMany({
    where: { dealId: { in: dealIds } },
  });
  await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  await prisma.sitePackage.deleteMany({ where: { id: { in: packageIds } } });
  created.clientIds.length = 0;
  created.dealIds.length = 0;
  created.packageIds.length = 0;
});

async function lead(
  opts: { withClient?: boolean; stage?: "NEGOTIATION" | "WON" | "LOST" } = {},
) {
  const suffix = randomUUID();
  const client =
    opts.withClient === false
      ? null
      : await prisma.client.create({
          data: {
            tenantId: TENANT,
            space: SPACE,
            companyName: `Lead Prospecção ${suffix}`,
            status: "LEAD",
          },
        });
  if (client) created.clientIds.push(client.id);
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      title: `Lead ${suffix}`,
      clientId: client?.id ?? null,
      pipelineId: prospectingPipelineId,
      stageId: prospectingStageId,
      stage: opts.stage ?? "NEGOTIATION",
      estimatedValue: 10,
    },
  });
  created.dealIds.push(deal.id);
  return { client, deal };
}

async function sitePackage(
  opts: {
    price?: number | null;
    active?: boolean;
    space?: string;
    tenantId?: string;
  } = {},
) {
  const suffix = randomUUID().slice(0, 8);
  const row = await prisma.sitePackage.create({
    data: {
      tenantId: opts.tenantId ?? TENANT,
      space: opts.space ?? SPACE,
      category: "WHATSAPP_IA",
      name: `CRM + IA WhatsApp ${suffix}`,
      slug: `crm-ia-${suffix}`,
      ctaLabel: "Quero",
      priceOverride: opts.price === undefined ? 197 : opts.price,
      active: opts.active ?? true,
    },
  });
  created.packageIds.push(row.id);
  return row;
}

async function slugOf(dealId: string) {
  const row = await prisma.deal.findUniqueOrThrow({
    where: { id: dealId },
    select: {
      pipelineId: true,
      stage: true,
      sitePackageId: true,
      estimatedValue: true,
      trialStartedAt: true,
      pipelineStage: { select: { slug: true } },
    },
  });
  return { ...row, slug: row.pipelineStage?.slug };
}

describe("convertDealToAcquisition", () => {
  it("move o MESMO negócio para 'Checkout iniciado' com o pacote e o valor do pacote", async () => {
    const { deal, client } = await lead();
    const pkg = await sitePackage({ price: 197 });

    const result = await convertDealToAcquisition({
      dealId: deal.id,
      sitePackageId: pkg.id,
    });

    const after = await slugOf(deal.id);
    expect(after.slug).toBe("checkout_iniciado");
    expect(after.pipelineId).toBe(result.pipelineId);
    expect(after.pipelineId).not.toBe(prospectingPipelineId);
    expect(after.sitePackageId).toBe(pkg.id);
    expect(Number(after.estimatedValue)).toBe(197);
    // Nada de teste iniciado: ninguém é cobrado nem recebe e-mail ainda.
    expect(after.trialStartedAt).toBeNull();
    // Mesmo negócio, mesmo cliente.
    const row = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(row.clientId).toBe(client!.id);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "deal.converted_to_acquisition" },
      }),
    ).toBe(1);
  });

  it("repetir (duplo clique) é recusado e não duplica nada", async () => {
    const { deal } = await lead();
    const pkg = await sitePackage();
    await convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id });

    await expect(
      convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "deal.converted_to_acquisition" },
      }),
    ).toBe(1);
  });

  it("duas conversões simultâneas: uma vale, a outra é recusada", async () => {
    const { deal } = await lead();
    const pkg = await sitePackage();

    const results = await Promise.allSettled([
      convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
      convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await slugOf(deal.id)).slug).toBe("checkout_iniciado");
    const rejected = results.find((r) => r.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictError,
    );
    // Uma única troca de etapa e uma única conversão na trilha.
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "deal.stage_changed" },
      }),
    ).toBe(1);
    expect(
      await prisma.commercialFlowEvent.count({
        where: { dealId: deal.id, type: "deal.converted_to_acquisition" },
      }),
    ).toBe(1);
  });

  it("sem cliente vinculado: recusa e não altera o negócio", async () => {
    const { deal } = await lead({ withClient: false });
    const pkg = await sitePackage();

    await expect(
      convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const after = await slugOf(deal.id);
    expect(after.pipelineId).toBe(prospectingPipelineId);
    expect(after.sitePackageId).toBeNull();
    expect(Number(after.estimatedValue)).toBe(10);
  });

  it("negócio ganho ou perdido não é convertido", async () => {
    const pkg = await sitePackage();
    for (const stage of ["WON", "LOST"] as const) {
      const { deal } = await lead({ stage });
      await expect(
        convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
      ).rejects.toBeInstanceOf(BadRequestError);
      expect((await slugOf(deal.id)).pipelineId).toBe(prospectingPipelineId);
    }
  });

  it("pacote sem preço, inativo ou de outro tenant/espaço é recusado e nada muda", async () => {
    const { deal } = await lead();
    const semPreco = await sitePackage({ price: null });
    const inativo = await sitePackage({ active: false });
    const outroEspaco = await sitePackage({ space: "solar" });
    const outroTenant = await sitePackage({
      tenantId: `t-conv-${randomUUID().slice(0, 6)}`,
    });

    for (const pkg of [semPreco, inativo, outroEspaco, outroTenant]) {
      await expect(
        convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id }),
      ).rejects.toBeInstanceOf(BadRequestError);
    }
    await expect(
      convertDealToAcquisition({
        dealId: deal.id,
        sitePackageId: "pacote-que-nao-existe",
      }),
    ).rejects.toBeInstanceOf(BadRequestError);

    const after = await slugOf(deal.id);
    expect(after.pipelineId).toBe(prospectingPipelineId);
    expect(after.sitePackageId).toBeNull();
    expect(Number(after.estimatedValue)).toBe(10);
  });

  it("negócio inexistente ou de outro tenant: 404", async () => {
    const pkg = await sitePackage();
    await expect(
      convertDealToAcquisition({ dealId: "nao-existe", sitePackageId: pkg.id }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const foreign = await prisma.deal.create({
      data: {
        tenantId: `t-conv-${randomUUID().slice(0, 6)}`,
        space: SPACE,
        title: "Alheio",
        stage: "NEGOTIATION",
      },
    });
    created.dealIds.push(foreign.id);
    await expect(
      convertDealToAcquisition({ dealId: foreign.id, sitePackageId: pkg.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("o ciclo de vida NÃO adota o negócio convertido: sem teste, sem cobrança, sem e-mail", async () => {
    const { deal, client } = await lead();
    const pkg = await sitePackage();
    await convertDealToAcquisition({ dealId: deal.id, sitePackageId: pkg.id });

    const pipeline = await resolveLifecyclePipeline(SPACE);
    const adopted = await lifecycleDealsByClient(SPACE, pipeline!, client!.id);

    expect(adopted).toEqual([]);
    expect(
      await prisma.invoice.count({ where: { clientId: client!.id } }),
    ).toBe(0);
    expect(
      await prisma.emailDeliveryQueue.count({
        where: { clientId: client!.id },
      }),
    ).toBe(0);
  });
});
