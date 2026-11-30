/**
 * Manutenção programada (Feature-064) contra o Postgres de teste: ativar
 * publica na ponte do LegisPro, desativar e expirar param, reativar não
 * duplica nem troca a data de publicação, e os caminhos genéricos de anúncio
 * não enxergam o aviso.
 *
 *   node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/saas-announcements/maintenance.integration.test.ts --maxWorkers=1
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";

requireTestDatabaseUrl();

vi.mock("@/auth", () => ({ auth: vi.fn() }));

// O pacote do escritório não importa para a manutenção (sem segmentação por
// pacote); fixa-se "free" para não depender do catálogo.
vi.mock("@backend/lib/saas-quota/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@backend/lib/saas-quota/account")>()),
  loadProductSegment: vi.fn(async (_org: string, productKey: string) => ({
    packageCode: "free",
    productKey,
  })),
}));

import { NotFoundError } from "@backend/lib/api-errors";
import { prisma } from "@backend/lib/prisma";
import {
  createMaintenance,
  deleteAnnouncement,
  listAnnouncements,
  listBridgeCommunications,
  listMaintenance,
  setMaintenanceActive,
  updateAnnouncement,
  updateMaintenance,
} from "./repository";

const RUN = `mt${Date.now()}`;
const HOUR = 60 * 60 * 1000;
const NOW = new Date();
const ACTOR = `${RUN}-ator`;
const created: string[] = [];

afterAll(async () => {
  await prisma.saasAnnouncement.deleteMany({ where: { id: { in: created } } });
  await prisma.commercialFlowEvent.deleteMany({
    where: { createdById: ACTOR },
  });
});

const at = (ms: number) => new Date(NOW.getTime() + ms);

async function novo(
  over: Partial<Parameters<typeof createMaintenance>[2]> = {},
) {
  const dto = await createMaintenance(
    prisma,
    ACTOR,
    {
      active: true,
      target: "erp_juridico",
      title: `${RUN} Manutenção`,
      body: "O sistema fica fora do ar por 1 hora.",
      maintenanceStartsAt: at(10 * HOUR).toISOString(),
      maintenanceEndsAt: at(11 * HOUR).toISOString(),
      showPopup: true,
      expiresAt: at(24 * HOUR).toISOString(),
      ...over,
    },
    NOW,
  );
  created.push(dto.id);
  return dto;
}

async function entregues(now: Date = NOW) {
  const out = await listBridgeCommunications(prisma, {
    organizationId: `${RUN}-org`,
    productKey: "erp_juridico",
    now,
  });
  return out.maintenance;
}

/** Vigentes (podem abrir o pop-up). */
async function ponte(now: Date = NOW) {
  return (await entregues(now)).filter((m) => m.live).map((m) => m.id);
}

/** Só histórico (desativados ou expirados há até 30 dias). */
async function historico(now: Date = NOW) {
  return (await entregues(now)).filter((m) => !m.live).map((m) => m.id);
}

async function trilha(id: string) {
  const rows = await prisma.commercialFlowEvent.findMany({
    where: {
      type: "saas.announcement_changed",
      createdById: ACTOR,
      metadata: { path: ["announcementId"], equals: id },
    },
    select: { metadata: true, message: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => (r.metadata as { action: string }).action);
}

describe("manutenção programada (Feature-064)", () => {
  it("ativar (true) publica para o LegisPro, com data de publicação e trilha", async () => {
    const dto = await novo();
    expect(dto).toMatchObject({
      active: true,
      state: "ACTIVE",
      target: "erp_juridico",
    });
    expect(dto.publishedAt).toBe(NOW.toISOString());
    expect(await ponte()).toContain(dto.id);
    expect(await trilha(dto.id)).toEqual(["activated"]);
  });

  it("desativar (false) para a entrega e preserva o registro; reativar mantém id e publicação, sem duplicar", async () => {
    const dto = await novo();
    const total = () =>
      prisma.saasAnnouncement.count({ where: { kind: "MAINTENANCE" } });
    const antes = await total();
    const off = await setMaintenanceActive(
      prisma,
      ACTOR,
      dto.id,
      false,
      at(HOUR),
    );
    expect(off).toMatchObject({ id: dto.id, active: false, state: "INACTIVE" });
    expect(await ponte(at(HOUR))).not.toContain(dto.id);
    // Para de abrir, mas segue no histórico do cliente.
    expect(await historico(at(HOUR))).toContain(dto.id);
    expect(
      (await listMaintenance(prisma, at(HOUR))).map((m) => m.id),
    ).toContain(dto.id);

    const on = await setMaintenanceActive(
      prisma,
      ACTOR,
      dto.id,
      true,
      at(2 * HOUR),
    );
    expect(on.id).toBe(dto.id);
    expect(on.publishedAt).toBe(dto.publishedAt);
    expect(await ponte(at(2 * HOUR))).toContain(dto.id);
    // Desligar e religar não cria outro aviso.
    expect(await total()).toBe(antes);
    expect(await trilha(dto.id)).toEqual([
      "activated",
      "deactivated",
      "activated",
    ]);
  });

  it("repetir o mesmo valor (duplo clique) não muda nada nem gera trilha", async () => {
    const dto = await novo();
    await setMaintenanceActive(prisma, ACTOR, dto.id, true, at(HOUR));
    await setMaintenanceActive(prisma, ACTOR, dto.id, true, at(HOUR));
    expect(await trilha(dto.id)).toEqual(["activated"]);
  });

  it("criado desligado não publica: sem data de publicação até a primeira ativação", async () => {
    const dto = await novo({ active: false });
    expect(dto.publishedAt).toBeNull();
    expect(await ponte()).not.toContain(dto.id);
    // Nunca publicado não vai nem para o histórico.
    expect(await historico()).not.toContain(dto.id);
    const on = await setMaintenanceActive(
      prisma,
      ACTOR,
      dto.id,
      true,
      at(HOUR),
    );
    expect(on.publishedAt).toBe(at(HOUR).toISOString());
  });

  it("expira sozinho: para de abrir, fica 30 dias no histórico e aparece como expirado; reativar vencido é recusado", async () => {
    const dto = await novo({ expiresAt: at(HOUR).toISOString() });
    expect(await ponte(at(30 * 60 * 1000))).toContain(dto.id);
    expect(await ponte(at(HOUR))).not.toContain(dto.id);
    expect(await historico(at(HOUR))).toContain(dto.id);
    expect(await historico(at(HOUR + 31 * 24 * HOUR))).not.toContain(dto.id);
    const lista = await listMaintenance(prisma, at(2 * HOUR));
    expect(lista.find((m) => m.id === dto.id)?.state).toBe("EXPIRED");

    await setMaintenanceActive(prisma, ACTOR, dto.id, false, at(2 * HOUR));
    await expect(
      setMaintenanceActive(prisma, ACTOR, dto.id, true, at(2 * HOUR)),
    ).rejects.toThrow(/expiração/);
    // Com nova expiração, a mesma manutenção volta (mesmo id).
    const de_novo = await updateMaintenance(
      prisma,
      ACTOR,
      dto.id,
      { active: true, expiresAt: at(5 * HOUR).toISOString() },
      at(2 * HOUR),
    );
    expect(de_novo).toMatchObject({ id: dto.id, state: "ACTIVE" });
  });

  it("criar já ativo com expiração vencida é recusado e não grava", async () => {
    const antes = await prisma.saasAnnouncement.count({
      where: { kind: "MAINTENANCE" },
    });
    await expect(novo({ expiresAt: at(-HOUR).toISOString() })).rejects.toThrow(
      /expiração/,
    );
    expect(
      await prisma.saasAnnouncement.count({ where: { kind: "MAINTENANCE" } }),
    ).toBe(antes);
  });

  it("editar mantém o id e a publicação; nova manutenção ganha outro id", async () => {
    const dto = await novo();
    const editado = await updateMaintenance(
      prisma,
      ACTOR,
      dto.id,
      { title: `${RUN} Manutenção remarcada`, target: "ALL", showPopup: false },
      at(HOUR),
    );
    expect(editado).toMatchObject({
      id: dto.id,
      target: "ALL",
      showPopup: false,
      publishedAt: dto.publishedAt,
    });
    const db = await prisma.saasAnnouncement.findUniqueOrThrow({
      where: { id: dto.id },
    });
    expect(db.products).toEqual([]);
    expect(await trilha(dto.id)).toEqual(["activated", "updated"]);

    const outra = await novo();
    expect(outra.id).not.toBe(dto.id);
  });

  it("a ponte entrega só texto e datas; anúncios e novidades não levam a manutenção", async () => {
    const dto = await novo();
    const out = await listBridgeCommunications(prisma, {
      organizationId: `${RUN}-org`,
      productKey: "erp_juridico",
      now: NOW,
    });
    expect(out.announcements.map((a) => a.id)).not.toContain(dto.id);
    expect(out.news.map((n) => n.id)).not.toContain(dto.id);
    const aviso = out.maintenance.find((m) => m.id === dto.id);
    expect(aviso).toEqual({
      id: dto.id,
      title: dto.title,
      body: dto.body,
      startsAt: dto.maintenanceStartsAt,
      endsAt: dto.maintenanceEndsAt,
      showPopup: true,
      publishedAt: dto.publishedAt,
      live: true,
    });
  });

  it("os caminhos genéricos de anúncio não listam, não editam e não apagam a manutenção", async () => {
    const dto = await novo();
    expect((await listAnnouncements(prisma)).map((a) => a.id)).not.toContain(
      dto.id,
    );
    await expect(
      updateAnnouncement(prisma, ACTOR, dto.id, { status: "PAUSED" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deleteAnnouncement(prisma, ACTOR, dto.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    const db = await prisma.saasAnnouncement.findUniqueOrThrow({
      where: { id: dto.id },
    });
    expect(db).toMatchObject({ status: "ACTIVE", deletedAt: null });
  });

  it("a trilha guarda só ids e enums, sem o texto do aviso", async () => {
    const dto = await novo({ body: "Texto sigiloso do aviso 12345" });
    const rows = await prisma.commercialFlowEvent.findMany({
      where: {
        createdById: ACTOR,
        metadata: { path: ["announcementId"], equals: dto.id },
      },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("sigiloso");
  });
});
