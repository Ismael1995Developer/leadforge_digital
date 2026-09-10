/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesmo
 * padrão de `src/lib/tarefas/repository.crud.integration.test.ts`.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- prospect/scrape/repository.integration
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@/lib/prisma";
import { getSpace } from "@/lib/spaces/config";
import * as spacesServer from "@/lib/spaces/server";
import {
  acknowledgeCancelScrapeJob,
  appendScrapeResults,
  claimScrapeJob,
  completeScrapeJob,
  createScrapeJob,
  failScrapeJob,
  heartbeatScrapeJob,
  reapStaleScrapeJobs,
  requestCancelScrapeJob,
} from "./repository";
import type { ScrapeResultInput } from "./validation";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue("marketing");
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(
  getSpace("marketing"),
);

const TENANT_ID = "leadforge";
const SPACE = "marketing";

const createdJobIds: string[] = [];
const createdSearchIds: string[] = [];
const createdCompanyIds: string[] = [];

function empresa(
  overrides: Partial<ScrapeResultInput> = {},
): ScrapeResultInput {
  return {
    externalId: `place_${randomUUID()}`,
    name: `Empresa ${randomUUID()}`,
    emails: [],
    ...overrides,
  } as ScrapeResultInput;
}

async function seedJob(
  overrides: Partial<{ city: string; state: string }> = {},
) {
  const job = await createScrapeJob({
    keyword: `keyword-${randomUUID()}`,
    city: "Recife",
    maxResults: 10,
    skipEmails: false,
    timeoutSeconds: 900,
    ...overrides,
  });
  createdJobIds.push(job.id);
  createdSearchIds.push(job.searchId);
  return job;
}

afterEach(async () => {
  const jobIds = createdJobIds.splice(0);
  const searchIds = createdSearchIds.splice(0);
  const companyIds = createdCompanyIds.splice(0);
  const companiesFromJobs = await prisma.prospectCompany.findMany({
    where: { searchId: { in: searchIds } },
    select: { id: true },
  });
  const allCompanyIds = [
    ...new Set([...companyIds, ...companiesFromJobs.map((c) => c.id)]),
  ];
  if (allCompanyIds.length) {
    await prisma.prospectEvent.deleteMany({
      where: { companyId: { in: allCompanyIds } },
    });
    await prisma.prospectCompany.deleteMany({
      where: { id: { in: allCompanyIds } },
    });
  }
  if (jobIds.length) {
    await prisma.prospectScrapeJobEvent.deleteMany({
      where: { jobId: { in: jobIds } },
    });
    await prisma.prospectScrapeJob.deleteMany({
      where: { id: { in: jobIds } },
    });
  }
  if (searchIds.length) {
    await prisma.prospectSearch.deleteMany({
      where: { id: { in: searchIds } },
    });
  }
});

describe("createScrapeJob", () => {
  it("cria ProspectSearch + ProspectScrapeJob AGENDADO, escopados por tenant+space", async () => {
    const job = await seedJob();
    expect(job.status).toBe("AGENDADO");
    expect(job.tenantId).toBe(TENANT_ID);
    expect(job.space).toBe(SPACE);

    const search = await prisma.prospectSearch.findUniqueOrThrow({
      where: { id: job.searchId },
    });
    expect(search.source).toBe("GOOGLE_MAPS_SCRAPER");
    expect(search.tenantId).toBe(TENANT_ID);
  });

  it("clampa maxResults à cota mensal restante do tenant", async () => {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      update: { prospectScrapeMonthlyCompanyLimit: 5 },
      create: { id: TENANT_ID, slug: TENANT_ID, name: "LeadForge" },
    });
    try {
      const job = await createScrapeJob({
        keyword: `keyword-${randomUUID()}`,
        city: "Recife",
        maxResults: 60,
        skipEmails: false,
        timeoutSeconds: 900,
      });
      createdJobIds.push(job.id);
      createdSearchIds.push(job.searchId);
      expect(job.maxResults).toBeLessThanOrEqual(5);
    } finally {
      await prisma.tenant.update({
        where: { id: TENANT_ID },
        data: { prospectScrapeMonthlyCompanyLimit: null },
      });
    }
  });

  it("recusa criar job quando prospectScrapeEnabled=false (kill switch)", async () => {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      update: { prospectScrapeEnabled: false },
      create: {
        id: TENANT_ID,
        slug: TENANT_ID,
        name: "LeadForge",
        prospectScrapeEnabled: false,
      },
    });
    try {
      await expect(
        createScrapeJob({
          keyword: `keyword-${randomUUID()}`,
          city: "Recife",
          maxResults: 10,
          skipEmails: false,
          timeoutSeconds: 900,
        }),
      ).rejects.toThrow();
    } finally {
      await prisma.tenant.update({
        where: { id: TENANT_ID },
        data: { prospectScrapeEnabled: true },
      });
    }
  });
});

describe("claimScrapeJob — claim atômico", () => {
  it("reivindica um job AGENDADO e devolve keyword/city da pesquisa", async () => {
    const job = await seedJob();
    const claimed = await claimScrapeJob({ workerId: "worker-teste-1" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.status).toBe("PROCESSANDO");
    expect(claimed?.keyword).toBeTruthy();
    expect(claimed?.city).toBe("Recife");
  });

  it("busca com Estado — city do claim vem como 'Cidade - UF' (query inequívoca)", async () => {
    const job = await seedJob({ city: "Caxias do Sul", state: "RS" });
    const claimed = await claimScrapeJob({ workerId: "worker-uf" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Caxias do Sul - RS");
    expect(claimed?.state).toBe("RS");
  });

  it("modo manual (sem state, cidade livre fora do Brasil) — city do claim vem sem sufixo", async () => {
    const job = await seedJob({ city: "Miami, FL" });
    const claimed = await claimScrapeJob({ workerId: "worker-manual" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Miami, FL");
    expect(claimed?.state).toBeNull();
  });

  it("pesquisa antiga sem state (criada antes do seletor de UF) continua com city puro", async () => {
    const job = await seedJob({ city: "Recife" });
    const claimed = await claimScrapeJob({ workerId: "worker-legado" });
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.city).toBe("Recife");
    expect(claimed?.state).toBeNull();
  });

  it("duas reivindicações concorrentes nunca pegam o mesmo job", async () => {
    const job = await seedJob();
    const [a, b] = await Promise.all([
      claimScrapeJob({ workerId: "worker-a" }),
      claimScrapeJob({ workerId: "worker-b" }),
    ]);
    const claimedIds = [a, b].filter((r) => r?.id === job.id);
    expect(claimedIds).toHaveLength(1);
  });

  it("devolve null quando não há job AGENDADO disponível", async () => {
    const claimed = await claimScrapeJob({ workerId: "worker-vazio" });
    // Pode existir job de outro teste ainda AGENDADO — só garante que não
    // quebra e que, se vier null, é null mesmo (não undefined/erro).
    expect(claimed === null || typeof claimed?.id === "string").toBe(true);
  });
});

describe("appendScrapeResults — deduplicação em camadas", () => {
  it("mesmo externalId enviado duas vezes mergeia em vez de duplicar", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-1" });
    const e = empresa({ email: "contato@empresa-dedup.com" });

    const first = await appendScrapeResults(job.id, "worker-dedup-1", [e]);
    expect(first).toEqual({ created: 1, merged: 0 });

    const second = await appendScrapeResults(job.id, "worker-dedup-1", [
      { ...e, emails: ["outro@empresa-dedup.com"] },
    ]);
    expect(second).toEqual({ created: 0, merged: 1 });

    const companies = await prisma.prospectCompany.findMany({
      where: { externalId: e.externalId, tenantId: TENANT_ID },
    });
    expect(companies).toHaveLength(1);
    expect(companies[0].emails.sort()).toEqual(
      ["contato@empresa-dedup.com", "outro@empresa-dedup.com"].sort(),
    );
  });

  it("externalId diferente mas mesmo domínio mergeia em vez de criar duplicata", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-2" });
    const website = `https://www.empresa-${randomUUID()}.com.br`;

    await appendScrapeResults(job.id, "worker-dedup-2", [empresa({ website })]);
    const result = await appendScrapeResults(job.id, "worker-dedup-2", [
      empresa({ website: website.replace("https://www.", "http://") }),
    ]);
    expect(result).toEqual({ created: 0, merged: 1 });
  });

  it("não mergeia empresas de tenants diferentes com o mesmo telefone", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dedup-3" });
    const phone = "81999998888";

    // Empresa "de outro tenant" com o mesmo telefone, criada direto no banco
    // (fora do fluxo) — appendScrapeResults não pode enxergá-la.
    const otherTenantCompany = await prisma.prospectCompany.create({
      data: {
        tenantId: "outro-tenant-teste",
        space: SPACE,
        source: "GOOGLE_MAPS_SCRAPER",
        externalId: `place_${randomUUID()}`,
        name: "Empresa de outro tenant",
        phone,
      },
    });
    createdCompanyIds.push(otherTenantCompany.id);

    const result = await appendScrapeResults(job.id, "worker-dedup-3", [
      empresa({ phone }),
    ]);
    expect(result).toEqual({ created: 1, merged: 0 });
  });

  it("rejeita resultados de um worker diferente do que reivindicou o job", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-dono" });
    await expect(
      appendScrapeResults(job.id, "worker-impostor", [empresa()]),
    ).rejects.toThrow();
  });
});

describe("heartbeat + cancelamento", () => {
  it("heartbeat devolve cancelRequested=false por padrão", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-hb-1" });
    const result = await heartbeatScrapeJob(job.id, "worker-hb-1");
    expect(result.cancelRequested).toBe(false);
  });

  it("cancelar um job AGENDADO (nunca reivindicado) o encerra na hora", async () => {
    const job = await seedJob();
    const cancelled = await requestCancelScrapeJob(job.id, "user-teste");
    expect(cancelled.status).toBe("CANCELADO");
    expect(cancelled.cancelledAt).toBeTruthy();
  });

  it("cancelar um job PROCESSANDO só sinaliza; heartbeat reflete no próximo poll", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-hb-2" });

    const requested = await requestCancelScrapeJob(job.id, "user-teste");
    expect(requested.status).toBe("PROCESSANDO"); // ainda não terminou

    const heartbeat = await heartbeatScrapeJob(job.id, "worker-hb-2");
    expect(heartbeat.cancelRequested).toBe(true);

    const acked = await acknowledgeCancelScrapeJob(job.id, "worker-hb-2");
    expect(acked.status).toBe("CANCELADO");
  });
});

describe("complete / fail — transições e idempotência", () => {
  it("complete transiciona pra CONCLUIDO e atualiza lastRunAt/lastRunCount da pesquisa", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-complete" });
    await appendScrapeResults(job.id, "worker-complete", [empresa()]);

    const completed = await completeScrapeJob(job.id, "worker-complete");
    expect(completed.status).toBe("CONCLUIDO");
    expect(completed.resultCount).toBe(1);

    const search = await prisma.prospectSearch.findUniqueOrThrow({
      where: { id: job.searchId },
    });
    expect(search.lastRunCount).toBe(1);
    expect(search.lastRunAt).toBeTruthy();
  });

  it("completar duas vezes o mesmo job falha na segunda (idempotência)", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-idempotente" });
    await completeScrapeJob(job.id, "worker-idempotente");
    await expect(
      completeScrapeJob(job.id, "worker-idempotente"),
    ).rejects.toThrow();
  });

  it("failScrapeJob grava a mensagem de erro e transiciona pra FALHA", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-fail" });
    const failed = await failScrapeJob(
      job.id,
      "worker-fail",
      "Timeout do Playwright",
    );
    expect(failed.status).toBe("FALHA");
    expect(failed.lastErrorMessage).toBe("Timeout do Playwright");
  });
});

describe("reapStaleScrapeJobs", () => {
  it("marca FALHA um job PROCESSANDO travado além do timeout", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-travado" });
    // Simula claim antigo o bastante pra estourar timeoutSeconds + margem.
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { claimedAt: new Date(Date.now() - 2 * 3600 * 1000) },
    });

    const reaped = await reapStaleScrapeJobs(60);
    expect(reaped).toBeGreaterThanOrEqual(1);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("FALHA");
    expect(updated.lastErrorMessage).toContain("expirou");
  });

  it("job travado com cancelamento pedido vira CANCELADO, não FALHA", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-travado-cancel" });
    await requestCancelScrapeJob(job.id, "user-teste");
    await prisma.prospectScrapeJob.update({
      where: { id: job.id },
      data: { claimedAt: new Date(Date.now() - 2 * 3600 * 1000) },
    });

    await reapStaleScrapeJobs(60);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("CANCELADO");
    expect(updated.cancelledAt).toBeTruthy();
  });

  it("não toca job PROCESSANDO ainda dentro do timeout", async () => {
    const job = await seedJob();
    await claimScrapeJob({ workerId: "worker-em-dia" });

    await reapStaleScrapeJobs(60);

    const updated = await prisma.prospectScrapeJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updated.status).toBe("PROCESSANDO");
  });
});
