/**
 * Regressão do incidente F6 (2026-09-21), contra o Postgres real.
 *
 * O teste "duas instâncias" de `opening-email.resend-limit` recarregou o módulo
 * com `vi.resetModules()` para simular outro processo, o módulo novo não
 * enxergou o mock do sender, e o aviso de abertura saiu pelo SMTP REAL — com as
 * credenciais que o Prisma carrega do `.env`. O sintoma: mais `SENT` do que
 * chamadas ao mock.
 *
 * Aqui a mesma recarga é feita e o mock é PERDIDO de propósito
 * (`vi.doUnmock`). O que se prova: o fluxo inteiro roda — OS, reserva,
 * tentativa gravada —, o envio é barrado no limite de saída SMTP antes do
 * transporte existir, e nenhum socket é aberto. Credenciais e host "de verdade"
 * estão no ambiente (falsos, e com um nome que não resolve): é a situação do
 * incidente, sem a trava de ambiente.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/opening-email.smtp-guard
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { takeSmtpGuardAttempts } from "../../../../test/guard-smtp";

const smtp = vi.hoisted(() => ({ sendEmail: vi.fn() }));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return { ...actual, getActiveSpaceId: vi.fn(), getActiveSpace: vi.fn() };
});
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: smtp.sendEmail };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { createTicket } from "./repository";
import { deliverOpeningEmail, type OpeningEmailOutcome } from "./opening-email";
import { saveTicketNotificationConfig } from "./notification-config";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const TENANT = "leadforge";
const T0 = new Date("2026-09-21T12:00:00.000Z");

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];

async function novaOS() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: `Chamado ${randomUUID()}`,
    requesterName: "Joana da Silva",
    requesterEmail: `solicitante-${randomUUID()}@cliente.test`,
    priority: "HIGH",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

/** O ambiente do incidente: host e credenciais presentes (aqui, falsos). */
function ambienteComCredenciais() {
  vi.stubEnv("SMTP_HOST", "smtp.provedor-real.invalid");
  vi.stubEnv("SMTP_PORT", "465");
  vi.stubEnv("SMTP_USER", "remetente-da-plataforma@smtp.test");
  vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
}

/**
 * Outra "instância", como no teste do incidente — registro de módulos limpo e
 * cliente Prisma próprio —, mas SEM registrar o mock de novo.
 */
async function outraInstanciaSemMock() {
  const g = globalThis as { prisma?: PrismaClient };
  const original = g.prisma;
  delete g.prisma;
  vi.resetModules();
  vi.doUnmock("@backend/lib/email/sender");
  try {
    const [mod, cliente] = await Promise.all([
      import("./opening-email"),
      import("@backend/lib/prisma"),
    ]);
    return { deliver: mod.deliverOpeningEmail, prisma: cliente.prisma };
  } finally {
    g.prisma = original;
  }
}

const contar = (rs: OpeningEmailOutcome[], o: OpeningEmailOutcome["outcome"]) =>
  rs.filter((r) => r.outcome === o).length;

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  smtp.sendEmail.mockReset();
  smtp.sendEmail.mockResolvedValue({ success: true });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: TENANT },
  });
  await saveTicketNotificationConfig(TENANT, SPACE, {
    newTicketEmail: "atendimento@equipe.test",
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  if (vi.isMockFunction(console.error)) vi.mocked(console.error).mockRestore();
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  if (t.length) {
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
  }
  if (k.length) {
    await prisma.taskActiveSession.deleteMany({ where: { taskId: { in: k } } });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: TENANT },
  });
});

describe("F6 — módulo recarregado que perde o mock do sender", () => {
  it("o aviso é tentado, barrado no limite de saída e gravado como FAILED — nenhum socket aberto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ambienteComCredenciais();
    const os = await novaOS();
    const B = await outraInstanciaSemMock();
    try {
      const r = await B.deliver(os.id, { trigger: "CREATE", now: T0 });

      // O mock se perdeu mesmo — é o cenário do incidente.
      expect(smtp.sendEmail).not.toHaveBeenCalled();
      expect(r.outcome).toBe("FAILED");
      expect(takeSmtpGuardAttempts()).toEqual([
        { layer: "transport", target: "smtp.provedor-real.invalid:465" },
      ]);

      // A falha fica registrada como qualquer falha de SMTP, sem erro cru.
      const tentativas = await prisma.ticketEmailAttempt.findMany({
        where: { delivery: { ticketId: os.id } },
      });
      expect(tentativas).toHaveLength(1);
      expect(tentativas[0].outcome).toBe("FAILED");
      expect(JSON.stringify(tentativas)).not.toMatch(
        /nao-e-senha-real|remetente-da-plataforma|provedor-real/,
      );
      // A OS continua lá, intacta.
      const depois = await prisma.ticket.findUniqueOrThrow({
        where: { id: os.id },
      });
      expect(depois.deletedAt).toBeNull();
    } finally {
      await B.prisma.$disconnect();
    }
  });

  it("duas instâncias em paralelo, uma sem mock: SENT só onde houve mock — nunca mais SENT que chamadas", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ambienteComCredenciais();
    const oss = [];
    for (let i = 0; i < 6; i++) oss.push(await novaOS());
    const B = await outraInstanciaSemMock();
    try {
      const rs = await Promise.all(
        oss.map((os, i) =>
          (i % 2 === 0 ? deliverOpeningEmail : B.deliver)(os.id, {
            trigger: "CREATE",
            now: T0,
          }),
        ),
      );

      // O sintoma do incidente era SENT > chamadas ao mock.
      expect(contar(rs, "SENT")).toBe(smtp.sendEmail.mock.calls.length);
      expect(contar(rs, "SENT")).toBe(3);
      expect(contar(rs, "FAILED")).toBe(3);
      const barradas = takeSmtpGuardAttempts();
      expect(barradas).toHaveLength(3);
      expect(barradas.every((a) => a.layer === "transport")).toBe(true);
    } finally {
      await B.prisma.$disconnect();
    }
  });
});
