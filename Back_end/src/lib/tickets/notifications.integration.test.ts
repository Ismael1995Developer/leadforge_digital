/**
 * Notificações na plataforma dos chamados, contra o Postgres real.
 *
 * O que só aparece com banco:
 *
 * - QUEM é a equipe: administradores e atribuídos ao espaço, ativos, com
 *   vínculo ativo COM O TENANT DO CHAMADO. `role = "admin"` não é escopado
 *   por tenant — sem o vínculo, o admin de outro tenant seria avisado;
 * - cada destinatário recebe cada ocorrência UMA vez, inclusive com várias
 *   execuções simultâneas (a garantia é do índice único do banco);
 * - nada de token, e-mail ou nome do solicitante em campo algum;
 * - a notificação nasce com o tenant e o espaço do chamado.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/notifications.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/spaces/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/spaces/server")>();
  return {
    ...actual,
    getActiveSpaceId: vi.fn(),
    getActiveSpace: vi.fn(),
  };
});
// Envolve (não substitui) a criação em lote, para um teste poder fazê-la
// falhar sem mexer nos delegates do Prisma — `spyOn` neles não sobrevive ao
// `mockRestore` e quebra as consultas seguintes.
vi.mock("@backend/lib/notificacoes/repository", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@backend/lib/notificacoes/repository")
    >();
  return {
    ...actual,
    createNotificationsIdempotent: vi.fn(actual.createNotificationsIdempotent),
  };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return { ...actual, logWarn: vi.fn().mockResolvedValue(undefined) };
});

import { prisma } from "@backend/lib/prisma";
import { getSpace } from "@backend/lib/spaces/config";
import * as spacesServer from "@backend/lib/spaces/server";
import { logWarn } from "@backend/lib/observability/logger";
import {
  countUnreadNotifications,
  createNotificationsIdempotent,
  listNotifications,
} from "@backend/lib/notificacoes/repository";
import { createTicket } from "./repository";
import {
  notifyTicketTeam,
  notifyTicketTeamSafe,
  resolveTicketTeam,
} from "./notifications";
import type { PublicTicketInput } from "./validation";

const SPACE = "myfamily";
const OUTRO_ESPACO = "marketing";
const TENANT_A = "leadforge";
const TENANT_B = `outro-${randomUUID().slice(0, 8)}`;
/** Escopo de leitura do sino: tenant + destinatário + Spaces permitidos. */
const escopo = (userId: string, allowedSpaces: string[]) => ({
  tenantId: TENANT_A,
  userId,
  allowedSpaces,
});
const NOME_SOLICITANTE = "Joana da Silva Solicitante";
const EMAIL_SOLICITANTE = "joana.solicitante@cliente.test";

vi.spyOn(spacesServer, "getActiveSpaceId").mockResolvedValue(SPACE);
vi.spyOn(spacesServer, "getActiveSpace").mockResolvedValue(getSpace(SPACE));

const ticketIds: string[] = [];
const taskIds: string[] = [];
const userIds: string[] = [];

interface UsuarioOpts {
  role?: string;
  spaces?: string[];
  active?: boolean;
  /** `undefined` = sem vínculo nenhum. */
  membership?: { tenantId: string; active?: boolean };
}

async function usuario(opts: UsuarioOpts = {}) {
  const user = await prisma.user.create({
    data: {
      email: `${randomUUID()}@exemplo.test`,
      password: "x",
      name: "Teste",
      role: opts.role ?? "admin",
      spaces: opts.spaces ?? [],
      active: opts.active ?? true,
    },
  });
  userIds.push(user.id);
  if (opts.membership) {
    await prisma.tenantMembership.create({
      data: {
        tenantId: opts.membership.tenantId,
        userId: user.id,
        role: "admin",
        active: opts.membership.active ?? true,
      },
    });
  }
  return user.id;
}

async function novaOS(subject = "Relatório não abre no fechamento do mês") {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    subject,
    requesterName: NOME_SOLICITANTE,
    requesterEmail: EMAIL_SOLICITANTE,
    requesterPhone: "51999998888",
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  ticketIds.push(ticket.id);
  if (ticket.taskId) taskIds.push(ticket.taskId);
  return ticket;
}

let seq = 950_000;
async function osDeOutroTenant() {
  seq += 1;
  const ticket = await prisma.ticket.create({
    data: {
      tenantId: TENANT_B,
      space: SPACE,
      number: seq,
      code: `TB-${seq}`,
      protocol: `OS-2026-${String(seq).padStart(6, "0")}`,
      type: "suporte",
      subject: "Chamado do outro tenant",
      requesterName: "Alguém",
      requesterEmail: `alguem-${randomUUID()}@outro.test`,
    },
  });
  ticketIds.push(ticket.id);
  return ticket;
}

const doTicket = (ticketId: string) =>
  prisma.notification.findMany({
    where: { entityType: "ticket", entityId: ticketId },
  });

/** Só as notificações dos usuários DESTE teste — o banco pode ter outros. */
const minhas = async (ticketId: string) =>
  (await doTicket(ticketId)).filter((n) => userIds.includes(n.userId));

/** Time padrão: quem DEVE e quem NÃO DEVE ser avisado. */
async function montarEquipe() {
  const m = { tenantId: TENANT_A };
  return {
    // devem receber
    admin: await usuario({ role: "admin", membership: m }),
    atribuido: await usuario({
      role: "colaborador",
      spaces: [SPACE],
      membership: m,
    }),
    // não devem receber
    outroEspaco: await usuario({
      role: "colaborador",
      spaces: [OUTRO_ESPACO],
      membership: m,
    }),
    semEspaco: await usuario({
      role: "colaborador",
      spaces: [],
      membership: m,
    }),
    legadoAutorizado: await usuario({ role: "admin" }),
    legadoNaoAutorizado: await usuario({
      role: "colaborador",
      spaces: [OUTRO_ESPACO],
    }),
    legadoDesativado: await usuario({ role: "admin", active: false }),
    vinculoRevogado: await usuario({
      role: "admin",
      membership: { tenantId: TENANT_A, active: false },
    }),
    adminOutroTenant: await usuario({
      role: "admin",
      membership: { tenantId: TENANT_B },
    }),
  };
}

beforeEach(async () => {
  vi.mocked(spacesServer.getActiveSpaceId).mockResolvedValue(SPACE);
  vi.mocked(logWarn).mockClear();
  // O tenant principal existe no banco de teste; a criação é idempotente.
  await prisma.tenant.upsert({
    where: { id: TENANT_A },
    create: { id: TENANT_A, slug: TENANT_A, name: TENANT_A },
    update: {},
  });
  await prisma.tenant.create({
    data: { id: TENANT_B, slug: TENANT_B, name: TENANT_B },
  });
});

afterEach(async () => {
  const t = ticketIds.splice(0);
  const k = taskIds.splice(0);
  const u = userIds.splice(0);
  if (t.length) {
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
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
  // Notification e TenantMembership caem em cascata com o usuário.
  if (u.length) await prisma.user.deleteMany({ where: { id: { in: u } } });
  await prisma.tenant.deleteMany({ where: { id: TENANT_B } });
});

describe("quem é a equipe do espaço", () => {
  it("administradores e atribuídos ao espaço, ativos e vinculados ao tenant", async () => {
    const e = await montarEquipe();

    const equipe = await resolveTicketTeam(TENANT_A, SPACE);

    expect(equipe).toContain(e.admin);
    expect(equipe).toContain(e.atribuido);
  });

  it("D17 inclui usuário legado ativo cuja autorização existente é comprovada", async () => {
    const e = await montarEquipe();
    expect(await resolveTicketTeam(TENANT_A, SPACE)).toContain(
      e.legadoAutorizado,
    );
  });

  it("D17 nega usuário legado sem permissão pertinente ao espaço", async () => {
    const e = await montarEquipe();
    expect(await resolveTicketTeam(TENANT_A, SPACE)).not.toContain(
      e.legadoNaoAutorizado,
    );
  });

  it("D17 nega usuário legado desativado", async () => {
    const e = await montarEquipe();
    expect(await resolveTicketTeam(TENANT_A, SPACE)).not.toContain(
      e.legadoDesativado,
    );
  });

  it("D17 nega usuário cujo vínculo com leadforge foi revogado", async () => {
    const e = await montarEquipe();
    expect(await resolveTicketTeam(TENANT_A, SPACE)).not.toContain(
      e.vinculoRevogado,
    );
  });

  it("NÃO inclui: outro espaço, sem espaço ou admin de outro tenant", async () => {
    const e = await montarEquipe();

    const equipe = await resolveTicketTeam(TENANT_A, SPACE);

    for (const [nome, id] of Object.entries({
      outroEspaco: e.outroEspaco,
      semEspaco: e.semEspaco,
      adminOutroTenant: e.adminOutroTenant,
    })) {
      expect(equipe, `${nome} não deveria ser avisado`).not.toContain(id);
    }
  });

  it("o admin do tenant B é a equipe do tenant B — e só dele", async () => {
    const e = await montarEquipe();

    expect(await resolveTicketTeam(TENANT_B, SPACE)).toContain(
      e.adminOutroTenant,
    );
    expect(await resolveTicketTeam(TENANT_B, SPACE)).not.toContain(e.admin);
  });
});

describe("OS aberta — a notificação persistente", () => {
  it("cada membro da equipe recebe UMA notificação; ninguém mais", async () => {
    const e = await montarEquipe();
    const os = await novaOS();

    const r = await notifyTicketTeam(os.id, { kind: "opened" });

    expect(r.created).toBeGreaterThanOrEqual(2);
    const donos = (await minhas(os.id)).map((n) => n.userId).sort();
    expect(donos).toEqual([e.admin, e.atribuido, e.legadoAutorizado].sort());
  });

  it("nasce persistente, não lida, com o link direto (entidade) para a OS", async () => {
    const e = await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    const n = (await minhas(os.id)).find((x) => x.userId === e.admin)!;
    expect(n.type).toBe("ticket.created");
    expect(n.readAt).toBeNull();
    expect(n.entityType).toBe("ticket");
    expect(n.entityId).toBe(os.id);
    expect(n.title).toContain(os.protocol as string);
    expect(n.message).toContain("Relatório não abre no fechamento do mês");
    // Aparece no sino e no contador de não lidas.
    const lista = await listNotifications(escopo(e.admin, [SPACE]));
    expect(lista.notifications.some((x) => x.id === n.id)).toBe(true);
    expect(
      await countUnreadNotifications(escopo(e.admin, [SPACE])),
    ).toBeGreaterThanOrEqual(1);
  });

  it("carrega o tenant e o espaço DO CHAMADO", async () => {
    await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    for (const n of await minhas(os.id)) {
      expect(n.tenantId).toBe(TENANT_A);
      expect(n.space).toBe(SPACE);
    }
  });

  it("não guarda nome, e-mail nem telefone do solicitante em campo algum", async () => {
    await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    for (const n of await minhas(os.id)) {
      const tudo = JSON.stringify(n);
      expect(tudo).not.toContain(NOME_SOLICITANTE);
      expect(tudo).not.toContain(EMAIL_SOLICITANTE);
      expect(tudo).not.toContain("51999998888");
    }
  });

  it("título e mensagem são texto puro — o assunto malicioso é só texto", async () => {
    await montarEquipe();
    const os = await novaOS('<img src=x onerror="alert(1)">');
    await notifyTicketTeam(os.id, { kind: "opened" });

    // Guardado como veio: quem o exibe (sino, `Notification` nativa) o trata
    // como texto, nunca como marcação. O que se garante aqui é que nada é
    // "interpretado" ou removido no meio do caminho de forma inconsistente.
    const n = (await minhas(os.id))[0];
    expect(n.message).toContain('<img src=x onerror="alert(1)">');
    expect(n.type).toBe("ticket.created");
  });

  it("assunto muito longo é abreviado", async () => {
    await montarEquipe();
    const os = await novaOS("x".repeat(140));
    await notifyTicketTeam(os.id, { kind: "opened" });

    const n = (await minhas(os.id))[0];
    expect(n.message.length).toBeLessThan(140);
    expect(n.message).toContain("…");
  });
});

describe("idempotência", () => {
  it("avisar de novo NÃO duplica", async () => {
    await montarEquipe();
    const os = await novaOS();

    await notifyTicketTeam(os.id, { kind: "opened" });
    const antes = (await minhas(os.id)).length;
    const segunda = await notifyTicketTeam(os.id, { kind: "opened" });
    const terceira = await notifyTicketTeam(os.id, { kind: "opened" });

    expect(segunda.created).toBe(0);
    expect(terceira.created).toBe(0);
    expect((await minhas(os.id)).length).toBe(antes);
  });

  it("execuções SIMULTÂNEAS também não duplicam — a garantia é do banco", async () => {
    await montarEquipe();
    const os = await novaOS();

    await Promise.all(
      Array.from({ length: 8 }, () =>
        notifyTicketTeam(os.id, { kind: "opened" }),
      ),
    );

    const mine = await minhas(os.id);
    const porUsuario = new Map<string, number>();
    for (const n of mine)
      porUsuario.set(n.userId, (porUsuario.get(n.userId) ?? 0) + 1);
    for (const [, qtd] of porUsuario) expect(qtd).toBe(1);
    expect(porUsuario.size).toBe(3);
  });

  it("outra OCORRÊNCIA do mesmo tipo notifica de novo; a mesma ocorrência, não", async () => {
    // Uma OS reaberta gera outra decisão, e ela não pode ser engolida por já
    // existir uma notificação antiga de "aprovado".
    await montarEquipe();
    const os = await novaOS();
    const primeira = new Date("2026-09-21T15:00:00.000Z");
    const segunda = new Date("2026-09-22T15:00:00.000Z");

    const a = await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "APPROVED",
      occurredAt: primeira,
    });
    const repetida = await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "APPROVED",
      occurredAt: primeira,
    });
    const nova = await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "APPROVED",
      occurredAt: segunda,
    });

    expect(a.created).toBeGreaterThan(0);
    expect(repetida.created).toBe(0);
    expect(nova.created).toBe(a.created);
  });
});

describe("aprovação pendente e decisões", () => {
  it("aprovação pendente: avisa a equipe, EXCETO quem acabou de triar", async () => {
    const e = await montarEquipe();
    const os = await novaOS();

    await notifyTicketTeam(
      os.id,
      { kind: "approval_requested", occurredAt: new Date() },
      { excludeUserId: e.admin },
    );

    const donos = (await minhas(os.id)).map((n) => n.userId);
    expect(donos).toContain(e.atribuido);
    expect(donos).not.toContain(e.admin); // quem praticou a ação sabe
    const n = (await minhas(os.id))[0];
    expect(n.type).toBe("ticket.approval_requested");
    expect(n.title).toMatch(/Aprovação pendente/);
  });

  it("cada decisão tem o seu tipo e o seu texto", async () => {
    await montarEquipe();
    const os = await novaOS();
    const t = (h: number) =>
      new Date(`2026-09-21T${String(h).padStart(2, "0")}:00:00.000Z`);

    await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "APPROVED",
      occurredAt: t(10),
    });
    await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "REJECTED",
      occurredAt: t(11),
    });
    await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "DEFERRED",
      occurredAt: t(12),
      deferredUntil: new Date("2026-12-01T03:00:00.000Z"),
    });
    await notifyTicketTeam(os.id, {
      kind: "approval_escalated",
      occurredAt: t(13),
    });

    const porTipo = new Map((await minhas(os.id)).map((n) => [n.type, n]));
    expect(porTipo.get("ticket.client_approved")?.title).toMatch(/aprovado/i);
    expect(porTipo.get("ticket.client_rejected")?.title).toMatch(/recusado/i);
    expect(porTipo.get("ticket.client_deferred")?.message).toContain(
      "01/12/2026",
    );
    expect(porTipo.get("ticket.approval_escalated")?.title).toMatch(
      /encaminhada/i,
    );
  });

  it("a recusa NÃO leva o motivo para a notificação — ele está na OS", async () => {
    await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "REJECTED",
      occurredAt: new Date(),
    });

    const n = (await minhas(os.id))[0];
    expect(n.message).toMatch(/registrado na OS/i);
  });
});

describe("sem token, em lugar nenhum", () => {
  it("nenhum campo de nenhuma notificação parece um token ou um link de aprovação", async () => {
    await montarEquipe();
    const os = await novaOS();
    const agora = new Date();
    await notifyTicketTeam(os.id, { kind: "opened" });
    await notifyTicketTeam(os.id, {
      kind: "approval_requested",
      occurredAt: agora,
    });
    await notifyTicketTeam(os.id, {
      kind: "approval_escalated",
      occurredAt: agora,
    });
    await notifyTicketTeam(os.id, {
      kind: "client_decision",
      decision: "APPROVED",
      occurredAt: agora,
    });

    const linhas = await minhas(os.id);
    expect(linhas.length).toBeGreaterThan(0);
    for (const n of linhas) {
      const tudo = JSON.stringify(n);
      expect(tudo).not.toMatch(/[a-f0-9]{64}/); // formato de token
      expect(tudo).not.toMatch(/aprovacao\?t=/i);
      expect(tudo).not.toMatch(/token/i);
      expect(tudo).not.toMatch(/https?:\/\//i); // nem link algum — o destino é fixo no cliente
    }
  });
});

describe("isolamento por tenant e por espaço", () => {
  it("chamado do tenant B avisa SÓ a equipe do tenant B", async () => {
    const e = await montarEquipe();
    const osB = await osDeOutroTenant();

    await notifyTicketTeam(osB.id, { kind: "opened" });

    const donos = (await minhas(osB.id)).map((n) => n.userId);
    expect(donos).toEqual([e.adminOutroTenant]);
    for (const n of await minhas(osB.id)) expect(n.tenantId).toBe(TENANT_B);
    // A equipe do tenant A não recebe nada do tenant B.
    expect(donos).not.toContain(e.admin);
    expect(donos).not.toContain(e.atribuido);
  });

  it("chamado do tenant A NUNCA chega ao admin do tenant B", async () => {
    const e = await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    expect((await minhas(os.id)).map((n) => n.userId)).not.toContain(
      e.adminOutroTenant,
    );
  });

  it("o sino só lista os espaços permitidos: outro espaço não vê nem conta", async () => {
    const e = await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    // O admin enxerga; se seus espaços permitidos NÃO incluem o da OS, some.
    expect(
      (await listNotifications(escopo(e.admin, [SPACE]))).notifications.some(
        (n) => n.entityId === os.id,
      ),
    ).toBe(true);
    expect(
      (
        await listNotifications(escopo(e.admin, [OUTRO_ESPACO]))
      ).notifications.some((n) => n.entityId === os.id),
    ).toBe(false);
    expect(
      await countUnreadNotifications(escopo(e.admin, [OUTRO_ESPACO])),
    ).toBe(0);
  });

  it("o usuário de outro espaço não tem notificação da OS", async () => {
    const e = await montarEquipe();
    const os = await novaOS();
    await notifyTicketTeam(os.id, { kind: "opened" });

    expect(
      await prisma.notification.count({
        where: { userId: e.outroEspaco, entityId: os.id },
      }),
    ).toBe(0);
  });
});

describe("falha nunca derruba o fluxo de negócio", () => {
  it("`notifyTicketTeamSafe` engole o erro, registra e devolve null", async () => {
    await montarEquipe();
    const os = await novaOS();
    vi.mocked(createNotificationsIdempotent).mockRejectedValueOnce(
      new Error("banco fora do ar"),
    );

    const r = await notifyTicketTeamSafe(os.id, { kind: "opened" });

    expect(r).toBeNull();
    expect(logWarn).toHaveBeenCalledTimes(1);
    // O erro cru não vira metadado; o suficiente para investigar é o id.
    const registrado = JSON.stringify(
      vi.mocked(logWarn).mock.calls[0][0].metadata,
    );
    expect(registrado).toContain(os.id);
    // E a OS não foi tocada.
    expect(
      await prisma.ticket.findUnique({ where: { id: os.id } }),
    ).not.toBeNull();
  });

  it("depois de uma falha, avisar de novo funciona — nada ficou marcado como feito", async () => {
    await montarEquipe();
    const os = await novaOS();
    vi.mocked(createNotificationsIdempotent).mockRejectedValueOnce(
      new Error("banco fora do ar"),
    );
    await notifyTicketTeamSafe(os.id, { kind: "opened" });
    expect((await minhas(os.id)).length).toBe(0);

    const r = await notifyTicketTeamSafe(os.id, { kind: "opened" });
    expect(r?.created).toBeGreaterThanOrEqual(2);
  });

  it("chamado inexistente não é erro: não notifica ninguém", async () => {
    expect(await notifyTicketTeam("nao-existe", { kind: "opened" })).toEqual({
      recipients: 0,
      created: 0,
    });
  });

  it("OS apagada não notifica", async () => {
    await montarEquipe();
    const os = await novaOS();
    await prisma.ticket.update({
      where: { id: os.id },
      data: { deletedAt: new Date() },
    });
    expect((await notifyTicketTeam(os.id, { kind: "opened" })).created).toBe(0);
  });
});
