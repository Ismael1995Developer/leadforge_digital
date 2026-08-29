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

const createdTemplateIds: string[] = [];
const createdMeetingIds: string[] = [];
const createdTaskIds: string[] = [];

async function createTemplate(
  questions: { id: string; label: string; type: "text" }[],
  defaultItems: { text: string }[],
) {
  const template = await prisma.meetingTemplate.create({
    data: {
      tenantId: TENANT_ID,
      space: null,
      name: `Template de teste ${randomUUID()}`,
      questions: questions as unknown as object,
      defaultItems: defaultItems as unknown as object,
    },
  });
  createdTemplateIds.push(template.id);
  return template;
}

afterEach(async () => {
  const meetingIds = createdMeetingIds.splice(0);
  const taskIds = createdTaskIds.splice(0);
  const templateIds = createdTemplateIds.splice(0);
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
