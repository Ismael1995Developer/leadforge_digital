/**
 * Teste de INTEGRAÇÃO contra o Postgres real de desenvolvimento — mesma
 * exceção documentada em tarefas/repository.crud.integration.test.ts.
 *
 * Cobre a resolução de variáveis dinâmicas (§8, "Variáveis Dinâmicas para
 * Templates") no ponto real de runtime: `startMeeting` semeia
 * `defaultItems`/`questions` do MeetingTemplate escolhido — server-side,
 * mesma transação lógica que cria a Task-âncora.
 *
 * Como rodar localmente:
 *   docker compose -f docker-compose.dev.yml up -d postgres
 *   npx prisma migrate deploy
 *   npm run test -- reunioes/repository.startMeeting
 */

import { randomUUID } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@backend/lib/prisma";
import { getSpace, type SpaceId } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import {
  cancelMeeting,
  createTemplate as createTemplateViaRepo,
  endMeeting,
  getMeeting,
  listMeetings,
  listTemplates,
  softDeleteMeeting,
  startMeeting,
  updateMeeting,
} from "./repository";

const TENANT_ID = "leadforge";
const SPACE: SpaceId = "marketing";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const OTHER_SPACE: SpaceId = "solar";

const createdTemplateIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdTaskIds: string[] = [];
const createdClientIds: string[] = [];
const createdDealIds: string[] = [];

async function createTemplate(
  questions: { id: string; label: string; type: "text" }[],
  defaultItems: { text: string }[],
  space: string | null = null,
  tenantId: string = TENANT_ID,
) {
  const template = await prisma.meetingTemplate.create({
    data: {
      tenantId,
      space,
      name: `Template de teste ${randomUUID()}`,
      questions: questions as unknown as object,
      defaultItems: defaultItems as unknown as object,
    },
  });
  createdTemplateIds.push(template.id);
  return template;
}

/** Helpers locais (PR10) — mesmo padrão de
 *  `crm/repository.deal-advance.integration.test.ts` (sem factory global no
 *  projeto, cada arquivo declara os seus). `tenantId` opcional (hotfix
 *  pós-#290, §11) — default `TENANT_ID`, usado com um id de outro tenant
 *  pelos testes de isolamento multi-tenant. */
async function createTestClient(opts?: {
  space?: SpaceId;
  deletedAt?: Date;
  tenantId?: string;
}) {
  const client = await prisma.client.create({
    data: {
      tenantId: opts?.tenantId ?? TENANT_ID,
      space: opts?.space ?? SPACE,
      companyName: `Cliente de teste ${randomUUID()}`,
      email: `cliente-${randomUUID()}@example.com`,
      deletedAt: opts?.deletedAt ?? null,
    },
  });
  createdClientIds.push(client.id);
  return client;
}

async function createTestDeal(opts?: {
  clientId?: string | null;
  space?: SpaceId;
  deletedAt?: Date;
  tenantId?: string;
}) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: opts?.tenantId ?? TENANT_ID,
      space: opts?.space ?? SPACE,
      title: `Negócio de teste ${randomUUID()}`,
      clientId: opts?.clientId ?? null,
      deletedAt: opts?.deletedAt ?? null,
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

const createdTenantIds: string[] = [];

/** Tenant secundário REAL (não só uma string de tenantId arbitrária) — o
 *  briefing pede explicitamente um tenant de teste de verdade, mesmo
 *  `Meeting`/`Client`/`Deal`/`MeetingTemplate` não terem FK pra `Tenant`
 *  (tenantId é campo solto nesses modelos, confirmado no schema). */
async function createTestTenant() {
  const tenant = await prisma.tenant.create({
    data: {
      slug: `tenant-test-${randomUUID()}`,
      name: "Tenant de teste (PR10 hotfix)",
    },
  });
  createdTenantIds.push(tenant.id);
  return tenant;
}

afterEach(async () => {
  // Hotfix pós-#290: garante que nenhum override de `getCurrentTenantId`
  // feito por um teste multi-tenant vaze pro próximo teste do arquivo.
  vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);

  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const templateIds = createdTemplateIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);
  const tenantIds = createdTenantIds.splice(0);
  if (meetingIds.length) {
    await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
  }
  if (taskIds.length) {
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
  }
  if (templateIds.length) {
    await prisma.meetingTemplate.deleteMany({
      where: { id: { in: templateIds } },
    });
  }
  if (dealIds.length) {
    await prisma.deal.deleteMany({ where: { id: { in: dealIds } } });
  }
  if (clientIds.length) {
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
  }
  if (tenantIds.length) {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
  }
});

describe("startMeeting — variáveis dinâmicas resolvidas server-side (§8)", () => {
  it("15. resolve {{meeting.title}}/{{user.name}}/{{space.name}} nos itens e perguntas semeados", async () => {
    const template = await createTemplate(
      [{ id: "q1", label: "Participantes: {{user.name}}", type: "text" }],
      [{ text: "Revisar pauta de {{meeting.title}} ({{space.name}})" }],
    );

    const result = await startMeeting(
      { templateRef: template.id, title: "Kickoff SellFlux" },
      undefined,
      { name: "Ismael", email: "ismael@example.com" },
    );
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: result.meeting.id },
    });
    const items = meeting.items as unknown as { text: string }[];
    const answers = meeting.answers as unknown as { label: string }[];
    expect(items[0].text).toBe(
      `Revisar pauta de Kickoff SellFlux (${getSpace(SPACE).name})`,
    );
    expect(answers[0].label).toBe("Participantes: Ismael");
  });

  it("variável desconhecida/indisponível → rejeita ANTES de criar Task ou Meeting (tudo-ou-nada)", async () => {
    const template = await createTemplate(
      [],
      [{ text: "Contatar {{client.companyName}}" }], // client não disponível no startMeeting
    );

    const tasksBefore = await prisma.task.count({
      where: { tenantId: TENANT_ID },
    });
    const meetingsBefore = await prisma.meeting.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      startMeeting({ templateRef: template.id, title: "Reunião X" }),
    ).rejects.toThrow(/não está disponível/);

    expect(await prisma.task.count({ where: { tenantId: TENANT_ID } })).toBe(
      tasksBefore,
    );
    expect(await prisma.meeting.count({ where: { tenantId: TENANT_ID } })).toBe(
      meetingsBefore,
    );
  });

  it("16. template sem nenhuma variável funciona exatamente como antes (compatibilidade)", async () => {
    const template = await createTemplate(
      [{ id: "q1", label: "Pauta livre", type: "text" }],
      [{ text: "Item fixo, sem chaves" }],
    );

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião comum",
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: result.meeting.id },
    });
    const items = meeting.items as unknown as { text: string }[];
    const answers = meeting.answers as unknown as { label: string }[];
    expect(items[0].text).toBe("Item fixo, sem chaves");
    expect(answers[0].label).toBe("Pauta livre");
  });

  it("startMeeting sem `actor` (compatibilidade com chamadas antigas) continua funcionando", async () => {
    const template = await createTemplate(
      [],
      [{ text: "Sem variável de usuário" }],
    );

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião sem actor",
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.anchorTaskId).toBeTruthy();
  });
});

describe("startMeeting — contexto opcional Client/Deal (PR10)", () => {
  it("1. sem Client/Deal — reunião interna continua válida, campos ficam null", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião interna",
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.meeting.clientId).toBeNull();
    expect(result.meeting.dealId).toBeNull();
  });

  it("2. Client válido sozinho — aceita e persiste", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião com cliente",
      clientId: client.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.meeting.clientId).toBe(client.id);
    expect(result.meeting.dealId).toBeNull();
  });

  it("3. Deal sem Client — dealId persiste, clientId fica null (CASO C)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const deal = await createTestDeal();

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião com negócio sem cliente",
      dealId: deal.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.meeting.dealId).toBe(deal.id);
    expect(result.meeting.clientId).toBeNull();
  });

  it("4. Deal com Client — deriva clientId automaticamente (CASO B)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();
    const deal = await createTestDeal({ clientId: client.id });

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião com negócio e cliente derivado",
      dealId: deal.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.meeting.dealId).toBe(deal.id);
    expect(result.meeting.clientId).toBe(client.id);
  });

  it("5. Deal + mesmo Client informado — aceita (CASO D)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();
    const deal = await createTestDeal({ clientId: client.id });

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião com negócio e cliente coincidentes",
      dealId: deal.id,
      clientId: client.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.meeting.dealId).toBe(deal.id);
    expect(result.meeting.clientId).toBe(client.id);
  });

  it("6. Deal + Client divergente — rejeita (CASO E), tudo-ou-nada (zero Task/Meeting)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();
    const otherClient = await createTestClient();
    const deal = await createTestDeal({ clientId: client.id });

    const tasksBefore = await prisma.task.count({
      where: { tenantId: TENANT_ID },
    });
    const meetingsBefore = await prisma.meeting.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com conflito",
        dealId: deal.id,
        clientId: otherClient.id,
      }),
    ).rejects.toThrow(/ainda não está vinculado a este cliente/);

    expect(await prisma.task.count({ where: { tenantId: TENANT_ID } })).toBe(
      tasksBefore,
    );
    expect(await prisma.meeting.count({ where: { tenantId: TENANT_ID } })).toBe(
      meetingsBefore,
    );
  });

  it("7. Deal sem Client + clientId enviado — rejeita (CASO F)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();
    const deal = await createTestDeal();

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com negócio sem cliente mas cliente enviado",
        dealId: deal.id,
        clientId: client.id,
      }),
    ).rejects.toThrow(/ainda não está vinculado a este cliente/);
  });

  it("8. Client de outro espaço — rejeita", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const otherSpaceClient = await createTestClient({ space: OTHER_SPACE });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com cliente de outro espaço",
        clientId: otherSpaceClient.id,
      }),
    ).rejects.toThrow(/Cliente inválido/);
  });

  it("9. Deal de outro espaço — rejeita", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const otherSpaceDeal = await createTestDeal({ space: OTHER_SPACE });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com negócio de outro espaço",
        dealId: otherSpaceDeal.id,
      }),
    ).rejects.toThrow(/Negócio inválido/);
  });

  it("10. Client soft-deletado — rejeita", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const deletedClient = await createTestClient({ deletedAt: new Date() });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com cliente soft-deletado",
        clientId: deletedClient.id,
      }),
    ).rejects.toThrow(/Cliente inválido/);
  });

  it("11. Deal soft-deletado — rejeita", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const deletedDeal = await createTestDeal({ deletedAt: new Date() });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com negócio soft-deletado",
        dealId: deletedDeal.id,
      }),
    ).rejects.toThrow(/Negócio inválido/);
  });

  it("11b. Deal válido aponta pra Client soft-deletado — rejeita (Deal→Client é autoridade, hotfix pós-#290 P1): nunca cria Meeting.dealId=X com clientId=null quando o Deal TEM cliente", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const softDeletedClient = await createTestClient({
      deletedAt: new Date(),
    });
    const deal = await createTestDeal({ clientId: softDeletedClient.id });

    const tasksBefore = await prisma.task.count({
      where: { tenantId: TENANT_ID },
    });
    const meetingsBefore = await prisma.meeting.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com Deal cujo Client foi soft-deletado",
        dealId: deal.id,
      }),
    ).rejects.toThrow(/cliente vinculado a este negócio não foi encontrado/);

    expect(await prisma.task.count({ where: { tenantId: TENANT_ID } })).toBe(
      tasksBefore,
    );
    expect(await prisma.meeting.count({ where: { tenantId: TENANT_ID } })).toBe(
      meetingsBefore,
    );
  });

  it("11c. Deal válido aponta pra Client de OUTRO espaço — rejeita (mesma autoridade Deal→Client)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const otherSpaceClient = await createTestClient({ space: OTHER_SPACE });
    const deal = await createTestDeal({ clientId: otherSpaceClient.id });

    await expect(
      startMeeting({
        templateRef: template.id,
        title: "Reunião com Deal cujo Client é de outro espaço",
        dealId: deal.id,
      }),
    ).rejects.toThrow(/cliente vinculado a este negócio não foi encontrado/);
  });

  it("12. template customizado de OUTRO espaço — rejeita fail-closed (hotfix pós-#290), zero Task/Meeting", async () => {
    // Antes deste hotfix: um `templateRef` que não resolvia (inexistente,
    // de outro espaço, soft-deletado, inativo) resultava numa reunião VAZIA
    // silenciosa em vez de travar — §8 do hotfix corrige isso pra um erro
    // explícito, ANTES de qualquer escrita (nunca mais zero itens
    // silenciosos, nem vazamento de conteúdo de outro espaço).
    const otherSpaceTemplate = await createTemplate(
      [],
      [{ text: "Item de outro espaço" }],
      OTHER_SPACE,
    );

    const tasksBefore = await prisma.task.count({
      where: { tenantId: TENANT_ID },
    });
    const meetingsBefore = await prisma.meeting.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      startMeeting({
        templateRef: otherSpaceTemplate.id,
        title: "Reunião com template de outro espaço",
      }),
    ).rejects.toThrow(/não encontrado ou indisponível/);

    expect(await prisma.task.count({ where: { tenantId: TENANT_ID } })).toBe(
      tasksBefore,
    );
    expect(await prisma.meeting.count({ where: { tenantId: TENANT_ID } })).toBe(
      meetingsBefore,
    );
  });

  it("12b. templateRef inexistente — rejeita fail-closed, zero Task/Meeting", async () => {
    const tasksBefore = await prisma.task.count({
      where: { tenantId: TENANT_ID },
    });
    const meetingsBefore = await prisma.meeting.count({
      where: { tenantId: TENANT_ID },
    });

    await expect(
      startMeeting({
        templateRef: `tpl_inexistente_${randomUUID()}`,
        title: "Reunião com template inexistente",
      }),
    ).rejects.toThrow(/não encontrado ou indisponível/);

    expect(await prisma.task.count({ where: { tenantId: TENANT_ID } })).toBe(
      tasksBefore,
    );
    expect(await prisma.meeting.count({ where: { tenantId: TENANT_ID } })).toBe(
      meetingsBefore,
    );
  });

  it("12c. template soft-deletado — rejeita fail-closed", async () => {
    const softDeleted = await createTemplate([], [{ text: "Item" }]);
    await prisma.meetingTemplate.update({
      where: { id: softDeleted.id },
      data: { deletedAt: new Date() },
    });

    await expect(
      startMeeting({
        templateRef: softDeleted.id,
        title: "Reunião com template soft-deletado",
      }),
    ).rejects.toThrow(/não encontrado ou indisponível/);
  });

  it("12d. template inativo (active=false) — rejeita fail-closed", async () => {
    const inactive = await createTemplate([], [{ text: "Item" }]);
    await prisma.meetingTemplate.update({
      where: { id: inactive.id },
      data: { active: false },
    });

    await expect(
      startMeeting({
        templateRef: inactive.id,
        title: "Reunião com template inativo",
      }),
    ).rejects.toThrow(/não encontrado ou indisponível/);
  });

  it("13. template global (space: null) — aceita normalmente em qualquer espaço", async () => {
    const globalTemplate = await createTemplate(
      [],
      [{ text: "Item global" }],
      null,
    );

    const result = await startMeeting({
      templateRef: globalTemplate.id,
      title: "Reunião com template global",
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    expect(result.anchorTaskId).toBeTruthy();
  });

  it("14. Task-âncora herda clientId/dealId do contexto resolvido", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const client = await createTestClient();
    const deal = await createTestDeal({ clientId: client.id });

    const result = await startMeeting({
      templateRef: template.id,
      title: "Reunião com herança na Task-âncora",
      dealId: deal.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    const anchor = await prisma.task.findUniqueOrThrow({
      where: { id: result.anchorTaskId },
    });
    expect(anchor.clientId).toBe(client.id);
    expect(anchor.dealId).toBe(deal.id);
  });
});

describe("startMeeting/getMeeting/listMeetings/listTemplates — isolamento multi-tenant (hotfix pós-#290, P1)", () => {
  it("tenant secundário: Meeting, Task-âncora e contexto nascem TODOS no tenant B — nunca em leadforge", async () => {
    const tenantB = await createTestTenant();
    const clientB = await createTestClient({ tenantId: tenantB.id });
    const dealB = await createTestDeal({
      tenantId: tenantB.id,
      clientId: clientB.id,
    });
    const templateB = await createTemplate(
      [],
      [{ text: "Item do tenant B" }],
      null,
      tenantB.id,
    );

    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    const result = await startMeeting({
      templateRef: templateB.id,
      title: "Reunião do tenant B",
      dealId: dealB.id,
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: result.meeting.id },
    });
    const anchor = await prisma.task.findUniqueOrThrow({
      where: { id: result.anchorTaskId },
    });

    // `createTask` resolve seu próprio tenant internamente (não foi
    // alterado por este hotfix) — a prova de que ele bate com o tenant
    // resolvido por `startMeeting` é exatamente isto: os dois batem com
    // tenantB, nunca com "leadforge".
    expect(meeting.tenantId).toBe(tenantB.id);
    expect(anchor.tenantId).toBe(tenantB.id);
    expect(meeting.clientId).toBe(clientB.id);
    expect(meeting.dealId).toBe(dealB.id);
    expect(meeting.tenantId).not.toBe(TENANT_ID);

    // Nunca vaza pro tenant default.
    const leakedInDefault = await prisma.meeting.findFirst({
      where: { id: result.meeting.id, tenantId: TENANT_ID },
    });
    expect(leakedInDefault).toBeNull();
  });

  it("cross-tenant: getMeeting/listMeetings do tenant B nunca retornam Meeting criada no tenant A (leadforge)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const resultA = await startMeeting({
      templateRef: template.id,
      title: "Reunião do tenant A (leadforge)",
    });
    createdMeetingIds.push(resultA.meeting.id);
    createdTaskIds.push(resultA.anchorTaskId);

    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    await expect(getMeeting(resultA.meeting.id)).resolves.toBeNull();
    const listB = await listMeetings();
    expect(listB.find((m) => m.id === resultA.meeting.id)).toBeUndefined();
  });

  it("cross-tenant: update/end/cancel/delete não podem operar numa Meeting de outro tenant (IDOR)", async () => {
    const template = await createTemplate([], [{ text: "Item" }]);
    const resultA = await startMeeting({
      templateRef: template.id,
      title: "Reunião do tenant A (leadforge) — alvo de tentativa cross-tenant",
    });
    createdMeetingIds.push(resultA.meeting.id);
    createdTaskIds.push(resultA.anchorTaskId);

    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    await expect(
      updateMeeting(resultA.meeting.id, { notes: "invasão" }),
    ).rejects.toThrow(/não encontrada/);
    await expect(endMeeting(resultA.meeting.id, { specs: [] })).rejects.toThrow(
      /não encontrada/,
    );
    await expect(cancelMeeting(resultA.meeting.id)).rejects.toThrow(
      /não encontrada/,
    );
    await expect(softDeleteMeeting(resultA.meeting.id)).rejects.toThrow(
      /não encontrada/,
    );

    // A Meeting do tenant A continua intacta (nada foi alterado por engano).
    vi.mocked(getCurrentTenantId).mockResolvedValue(TENANT_ID);
    const stillThere = await getMeeting(resultA.meeting.id);
    expect(stillThere?.status).toBe("IN_PROGRESS");
    expect(stillThere?.deletedAt).toBeNull();
  });

  it("templates: listTemplates/getTemplateByRef (via startMeeting) do tenant B nunca resolvem/listam template customizado do tenant A", async () => {
    const templateA = await createTemplate(
      [],
      [{ text: "Item do tenant A" }],
      null,
    );

    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    const listB = await listTemplates();
    expect(listB.some((t) => t.ref === templateA.id)).toBe(false);

    await expect(
      startMeeting({
        templateRef: templateA.id,
        title: "Tentativa de usar template do tenant A a partir do tenant B",
      }),
    ).rejects.toThrow(/não encontrado ou indisponível/);
  });

  it("createTemplate grava o tenant ATUAL (tenant B), nunca o default", async () => {
    const tenantB = await createTestTenant();
    vi.mocked(getCurrentTenantId).mockResolvedValue(tenantB.id);

    const created = await createTemplateViaRepo({
      name: "Template criado no tenant B",
      questions: [],
      defaultItems: [],
    });
    const row = await prisma.meetingTemplate.findUniqueOrThrow({
      where: { id: created.ref },
    });
    createdTemplateIds.push(row.id);
    expect(row.tenantId).toBe(tenantB.id);
  });
});
