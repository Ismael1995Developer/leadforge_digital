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
vi.mock("@/lib/tenant/context", () => ({
  getCurrentTenantId: vi.fn().mockResolvedValue("leadforge"),
}));

import { prisma } from "@/lib/prisma";
import { getSpace, type SpaceId } from "@/lib/spaces/config";
import * as spacesServer from "@/lib/spaces/server";
import { startMeeting } from "./repository";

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
) {
  const template = await prisma.meetingTemplate.create({
    data: {
      tenantId: TENANT_ID,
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
 *  projeto, cada arquivo declara os seus). */
async function createTestClient(opts?: { space?: SpaceId; deletedAt?: Date }) {
  const client = await prisma.client.create({
    data: {
      tenantId: TENANT_ID,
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
}) {
  const deal = await prisma.deal.create({
    data: {
      tenantId: TENANT_ID,
      space: opts?.space ?? SPACE,
      title: `Negócio de teste ${randomUUID()}`,
      clientId: opts?.clientId ?? null,
      deletedAt: opts?.deletedAt ?? null,
    },
  });
  createdDealIds.push(deal.id);
  return deal;
}

afterEach(async () => {
  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const templateIds = createdTemplateIds.splice(0);
  const dealIds = createdDealIds.splice(0);
  const clientIds = createdClientIds.splice(0);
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

  it("12. template customizado de OUTRO espaço — nunca resolve (hotfix de segurança do lookup): inicia sem herdar o conteúdo alheio", async () => {
    // `startMeeting` já tolerava (antes do PR10) um `templateRef` inexistente
    // — segue o mesmo caminho seguro (nenhum default item/pergunta) em vez de
    // travar a reunião; o que o hotfix corrige é NUNCA mais resolver um
    // template de OUTRO espaço (antes: `getTemplateByRef` sem filtro de
    // `space` vazava esse conteúdo pra qualquer espaço que soubesse o id).
    const otherSpaceTemplate = await createTemplate(
      [],
      [{ text: "Item de outro espaço" }],
      OTHER_SPACE,
    );

    const result = await startMeeting({
      templateRef: otherSpaceTemplate.id,
      title: "Reunião com template de outro espaço",
    });
    createdMeetingIds.push(result.meeting.id);
    createdTaskIds.push(result.anchorTaskId);

    const meeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: result.meeting.id },
    });
    const items = meeting.items as unknown as { text: string }[];
    expect(items).toHaveLength(0);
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
