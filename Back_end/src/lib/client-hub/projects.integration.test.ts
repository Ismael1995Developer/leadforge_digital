/**
 * Consulta do Hub só no banco de teste.
 *
 * node scripts/run-with-test-env.mjs npx vitest run Back_end/src/lib/client-hub/projects.integration.test.ts --maxWorkers=1
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@backend/lib/prisma";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { AGENCY_SERVICE_ABSENT, listClientHubProjects } from "./projects";

requireTestDatabaseUrl();

const RUN = `hub014-${Date.now()}`;
const TENANT = "leadforge";
const SPACE = "marketing";
const SECRET_NOTE = `nota-interna-${RUN}`;
const SECRET_PRICE = "9876.54";

let clientId = "";
let otherClientId = "";
const planIds: string[] = [];
const serviceIds: string[] = [];

beforeAll(async () => {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: RUN,
      notes: SECRET_NOTE,
      phone: "11999990000",
      cpfCnpj: "00000000000",
    },
  });
  const other = await prisma.client.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      companyName: `${RUN}-outro`,
    },
  });
  clientId = client.id;
  otherClientId = other.id;

  const hidden = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      name: `${RUN}-andamento`,
      objective: SECRET_NOTE,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: new Date("2026-12-01T00:00:00.000Z"),
      ticketPortalVisible: false,
      stages: {
        create: {
          tenantId: TENANT,
          space: SPACE,
          code: "DEVELOPMENT",
          label: "Execução",
          position: 1,
          status: "IN_PROGRESS",
        },
      },
    },
  });
  const visible = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      name: `${RUN}-entrega`,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: new Date("2026-11-20T00:00:00.000Z"),
      ticketPortalVisible: true,
    },
  });
  const otherSpace = await prisma.projectPlan.create({
    data: {
      tenantId: TENANT,
      space: "solar",
      clientId,
      name: `${RUN}-solar`,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: new Date("2026-11-15T00:00:00.000Z"),
    },
  });
  planIds.push(hidden.id, visible.id, otherSpace.id);

  const paused = await prisma.contractedService.create({
    data: {
      tenantId: TENANT,
      space: SPACE,
      clientId,
      serviceId: `${RUN}-pausado`,
      serviceName: "Pausado",
      status: "PAUSED",
      price: SECRET_PRICE,
    },
  });
  serviceIds.push(paused.id);
});

afterAll(async () => {
  await prisma.projectPlan.deleteMany({ where: { id: { in: planIds } } });
  await prisma.contractedService.deleteMany({
    where: { id: { in: serviceIds } },
  });
  await prisma.client.deleteMany({
    where: { id: { in: [clientId, otherClientId] } },
  });
});

describe("consulta do Client Hub", () => {
  it("sem serviço ativo devolve a lista vazia e o texto da agência", async () => {
    const view = await listClientHubProjects({
      tenantId: TENANT,
      space: SPACE,
      clientId,
    });
    expect(view.projects).toEqual([]);
    expect(view.emptyMessage).toBe(AGENCY_SERVICE_ABSENT);
  });

  it("com serviço ativo lista só o recorte e omite dinheiro e nota", async () => {
    const active = await prisma.contractedService.create({
      data: {
        tenantId: TENANT,
        space: SPACE,
        clientId,
        serviceId: `${RUN}-ativo`,
        serviceName: "Site",
        status: "ACTIVE",
        price: SECRET_PRICE,
      },
    });
    serviceIds.push(active.id);

    const view = await listClientHubProjects({
      tenantId: TENANT,
      space: SPACE,
      clientId,
    });
    const encoded = JSON.stringify(view);
    expect(encoded).not.toContain(SECRET_NOTE);
    expect(encoded).not.toContain(SECRET_PRICE);
    expect(encoded).not.toContain("phone");
    expect(encoded).not.toContain("cpf");

    expect(view.emptyMessage).toBeNull();
    expect(view.projects.map((item) => item.name).sort()).toEqual(
      [`${RUN}-andamento`, `${RUN}-entrega`].sort(),
    );
    const running = view.projects.find((item) =>
      item.name.endsWith("andamento"),
    );
    expect(running).toMatchObject({
      status: "IN_PROGRESS",
      stageCode: "DEVELOPMENT",
      stageLabel: "Execução",
      deadline: "2026-12-01T00:00:00.000Z",
      deliveryVisible: false,
    });
    const delivery = view.projects.find((item) =>
      item.name.endsWith("entrega"),
    );
    expect(delivery?.deliveryVisible).toBe(true);

    const foreign = await listClientHubProjects({
      tenantId: TENANT,
      space: SPACE,
      clientId: otherClientId,
    });
    expect(foreign.projects).toEqual([]);
    expect(foreign.emptyMessage).toBe(AGENCY_SERVICE_ABSENT);
  });
});
