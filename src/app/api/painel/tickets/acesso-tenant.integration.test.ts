/**
 * Quem opera os Tickets — contra as rotas reais, Postgres de teste.
 *
 * Nesta fase os Tickets são single-tenant (dono `leadforge`, ver
 * `tickets/scope.ts`). Antes, as rotas do painel provavam só "há sessão" ou
 * "é admin"; o repositório filtrava pelo leadforge, mas QUEM podia chamar não
 * era conferido: um admin de outro tenant listava, lia, editava, excluía e
 * triava os chamados do MyFamily (auditoria F1).
 *
 * A suíte é uma TABELA: cada rota é chamada por cada tipo de ator. Para quem
 * não tem acesso, a asserção é sempre a mesma — 403 E o chamado, os anexos, a
 * tarefa e os e-mails IDÊNTICOS ao de antes. Recusar e gravar uma parte seria
 * pior que não recusar.
 *
 * Só a SESSÃO, o COOKIE, o SMTP e o registro de log são simulados.
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- painel/tickets/acesso-tenant.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
const cookieStore: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore[name] ? { name, value: cookieStore[name] } : undefined,
    set: (name: string, value: string) => {
      cookieStore[name] = value;
    },
  }),
}));
vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...real, sendEmail: vi.fn().mockResolvedValue({ success: true }) };
});
vi.mock("@backend/lib/observability/logger", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/observability/logger")>();
  return {
    ...actual,
    logWarn: vi.fn().mockResolvedValue(undefined),
    logError: vi.fn().mockResolvedValue(undefined),
  };
});

import { auth } from "@/auth";
import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { createTicket } from "@backend/lib/tickets/repository";
import type { PublicTicketInput } from "@backend/lib/tickets/validation";
import { GET as listar } from "./route";
import {
  GET as detalhe,
  PATCH as editar,
  DELETE as excluir,
} from "./[id]/route";
import { GET as baixarAnexo } from "./[id]/anexos/[attachmentId]/download/route";
import { GET as triagemGet, POST as triagemPost } from "./[id]/triagem/route";
import { POST as criarTarefa } from "./[id]/tarefa/route";
import { POST as vincularProjeto } from "./[id]/vinculo-projeto/route";
import { GET as projetosElegiveis } from "./[id]/projetos-elegiveis/route";
import { POST as reenviar } from "./[id]/reenviar-abertura/route";
import {
  GET as aprovadoresGet,
  PUT as aprovadoresPut,
} from "./aprovadores/route";
import { GET as avisosGet, PUT as avisosPut } from "./avisos/route";
import { GET as relatorio } from "../relatorios/tickets/route";

const SPACE = "myfamily";
const sfx = randomUUID().slice(0, 8);
const T_OUTRO = `acesso-b-${sfx}`;

const criados = {
  users: [] as string[],
  tickets: [] as string[],
  tasks: [] as string[],
};

type Vinculo = [tenantId: string, role: "owner" | "member", active?: boolean];

async function usuario(
  opts: { role?: string; master?: boolean; tenants?: Vinculo[] } = {},
) {
  const u = await prisma.user.create({
    data: {
      email: `${randomUUID()}@acesso.test`,
      password: "x",
      name: "Fixture Acesso",
      role: opts.role ?? "admin",
      isMasterAdmin: opts.master ?? false,
      spaces: [SPACE],
    },
  });
  criados.users.push(u.id);
  for (const [tenantId, role, active] of opts.tenants ?? []) {
    await prisma.tenantMembership.create({
      data: { tenantId, userId: u.id, role, active: active ?? true },
    });
  }
  return u;
}

function sessao(
  u: { id: string; role: string } | null,
  tenantClaim?: string,
): void {
  vi.mocked(auth).mockResolvedValue(
    (u
      ? {
          user: {
            id: u.id,
            role: u.role,
            spaces: [SPACE],
            tenantId: tenantClaim,
          },
        }
      : null) as unknown as Awaited<ReturnType<typeof auth>>,
  );
}

async function chamado() {
  const { ticket } = await createTicket({
    space: SPACE,
    type: "suporte",
    category: "site_b2b",
    subject: "Chamado do acesso",
    requesterName: "Joana da Silva",
    requesterEmail: "joana@cliente.test",
    priority: "MEDIUM",
    consent: true,
  } as PublicTicketInput);
  criados.tickets.push(ticket.id);
  if (ticket.taskId) criados.tasks.push(ticket.taskId);
  const anexo = await prisma.ticketAttachment.create({
    data: {
      ticketId: ticket.id,
      fileName: "evidencia.png",
      filePath: `tickets/${SPACE}/nao-existe-${sfx}.png`,
      mimeType: "image/png",
      size: 10,
    },
  });
  return { ticket, anexo };
}

/** Tudo que uma rota poderia alterar no chamado. */
async function estado(ticketId: string) {
  const [ticket, anexos, tarefas, entregas, eventos, notificacoes] =
    await Promise.all([
      prisma.ticket.findUnique({ where: { id: ticketId } }),
      prisma.ticketAttachment.count({ where: { ticketId } }),
      prisma.task.findMany({ where: { ticketId } }),
      prisma.ticketEmailDelivery.count({ where: { ticketId } }),
      prisma.commercialFlowEvent.count({ where: { ticketId } }),
      prisma.notification.count({
        where: { entityType: "ticket", entityId: ticketId },
      }),
    ]);
  return JSON.parse(
    JSON.stringify({
      ticket,
      anexos,
      tarefas,
      entregas,
      eventos,
      notificacoes,
    }),
  );
}

const url = (caminho: string) => `http://localhost/api/painel${caminho}`;
const json = (method: string, caminho: string, body?: unknown) =>
  new NextRequest(url(caminho), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string, attachmentId?: string) => ({
  params: Promise.resolve({ id, attachmentId: attachmentId ?? "" }),
});

interface Rota {
  nome: string;
  /** Nível que a rota já exigia: qualquer autenticado, admin, ou dono da conta. */
  nivel: "usuario" | "admin" | "dono";
  rodar: (t: { id: string }, anexoId: string) => Promise<Response>;
}

const ROTAS: Rota[] = [
  {
    nome: "GET lista",
    nivel: "usuario",
    rodar: () => listar(json("GET", "/tickets")),
  },
  {
    nome: "GET detalhe",
    nivel: "usuario",
    rodar: (t) => detalhe(json("GET", `/tickets/${t.id}`), ctx(t.id)),
  },
  {
    nome: "PATCH edição",
    nivel: "usuario",
    rodar: (t) =>
      editar(
        json("PATCH", `/tickets/${t.id}`, { status: "RESOLVED" }),
        ctx(t.id),
      ),
  },
  {
    nome: "DELETE exclusão",
    nivel: "usuario",
    rodar: (t) => excluir(json("DELETE", `/tickets/${t.id}`), ctx(t.id)),
  },
  {
    nome: "GET anexo",
    nivel: "usuario",
    rodar: (t, a) =>
      baixarAnexo(
        json("GET", `/tickets/${t.id}/anexos/${a}/download`),
        ctx(t.id, a),
      ),
  },
  {
    nome: "GET relatório de tickets",
    nivel: "usuario",
    rodar: () => relatorio(json("GET", "/relatorios/tickets")),
  },
  {
    nome: "GET triagem (prévia financeira)",
    nivel: "admin",
    rodar: (t) =>
      triagemGet(json("GET", `/tickets/${t.id}/triagem`), ctx(t.id)),
  },
  {
    nome: "POST triagem",
    nivel: "admin",
    rodar: (t) =>
      triagemPost(
        json("POST", `/tickets/${t.id}/triagem`, {
          priority: "HIGH",
          estimatedMinutes: 60,
          billable: true,
          technicalAnalysis: "análise",
        }),
        ctx(t.id),
      ),
  },
  {
    nome: "POST tarefa",
    nivel: "admin",
    rodar: (t) =>
      criarTarefa(json("POST", `/tickets/${t.id}/tarefa`), ctx(t.id)),
  },
  {
    nome: "POST vínculo com projeto",
    nivel: "admin",
    rodar: (t) =>
      vincularProjeto(
        json("POST", `/tickets/${t.id}/vinculo-projeto`, {
          decision: "REJECT",
        }),
        ctx(t.id),
      ),
  },
  {
    nome: "GET projetos elegíveis",
    nivel: "admin",
    rodar: (t) =>
      projetosElegiveis(
        json("GET", `/tickets/${t.id}/projetos-elegiveis`),
        ctx(t.id),
      ),
  },
  {
    nome: "POST reenviar aviso",
    nivel: "admin",
    rodar: (t) =>
      reenviar(json("POST", `/tickets/${t.id}/reenviar-abertura`), ctx(t.id)),
  },
  {
    nome: "GET aprovadores (configuração)",
    nivel: "dono",
    rodar: () => aprovadoresGet(),
  },
  {
    nome: "PUT aprovadores (configuração)",
    nivel: "dono",
    rodar: () =>
      aprovadoresPut(
        json("PUT", "/tickets/aprovadores", {
          requireExternalApproval: false,
          responseDeadlineHours: 48,
        }),
      ),
  },
  {
    nome: "GET avisos (configuração)",
    nivel: "dono",
    rodar: () => avisosGet(),
  },
  {
    nome: "PUT avisos (configuração)",
    nivel: "dono",
    rodar: () =>
      avisosPut(
        json("PUT", "/tickets/avisos", { newTicketEmail: "x@equipe.test" }),
      ),
  },
];

beforeEach(async () => {
  for (const k of Object.keys(cookieStore)) delete cookieStore[k];
  cookieStore["lf_space"] = SPACE;
  vi.mocked(sendEmail).mockClear();
  await prisma.tenant.create({
    data: { id: T_OUTRO, slug: T_OUTRO, name: T_OUTRO },
  });
});

afterEach(async () => {
  const t = criados.tickets.splice(0);
  const k = criados.tasks.splice(0);
  if (t.length) {
    await prisma.ticketEmailDelivery.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.commercialFlowEvent.deleteMany({
      where: { ticketId: { in: t } },
    });
    await prisma.notification.deleteMany({
      where: { entityType: "ticket", entityId: { in: t } },
    });
  }
  if (k.length) {
    await prisma.taskActiveSession.deleteMany({ where: { taskId: { in: k } } });
    await prisma.task.deleteMany({ where: { id: { in: k } } });
  }
  if (t.length) await prisma.ticket.deleteMany({ where: { id: { in: t } } });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: T_OUTRO },
  });
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: T_OUTRO },
  });
  await prisma.user.deleteMany({
    where: { id: { in: criados.users.splice(0) } },
  });
  await prisma.tenant.deleteMany({ where: { id: T_OUTRO } });
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Quem NÃO tem acesso: 403 em TODA rota, e nada muda
// ---------------------------------------------------------------------------

describe("quem não prova acesso ao tenant dos Tickets: 403 em toda rota, e nada muda", () => {
  const ATORES: [
    string,
    () => Promise<{ id: string; role: string }>,
    string?,
  ][] = [
    [
      "admin de OUTRO tenant (membro só de lá)",
      () => usuario({ tenants: [[T_OUTRO, "member"]] }),
      T_OUTRO,
    ],
    [
      "DONO de outro tenant",
      () => usuario({ tenants: [[T_OUTRO, "owner"]] }),
      T_OUTRO,
    ],
    [
      "admin com o vínculo do leadforge REVOGADO",
      () => usuario({ tenants: [["leadforge", "member", false]] }),
      "leadforge",
    ],
    [
      "vínculo do leadforge revogado e outro tenant ativo",
      () =>
        usuario({
          tenants: [
            ["leadforge", "member", false],
            [T_OUTRO, "member"],
          ],
        }),
      T_OUTRO,
    ],
    [
      "admin de outro tenant com o token afirmando ser do leadforge",
      () => usuario({ tenants: [[T_OUTRO, "owner"]] }),
      "leadforge",
    ],
  ];

  for (const [descricao, criarAtor, claim] of ATORES) {
    describe(descricao, () => {
      for (const rota of ROTAS) {
        it(`${rota.nome} → 403, chamado intacto`, async () => {
          const { ticket, anexo } = await chamado();
          const ator = await criarAtor();
          sessao(ator, claim);
          const antes = await estado(ticket.id);

          const res = await rota.rodar(ticket, anexo.id);

          expect(res.status).toBe(403);
          expect(await estado(ticket.id)).toEqual(antes);
          expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
        });
      }
    });
  }

  it("o cookie de tenant não abre a porta: dono de outro tenant com o cookie no leadforge", async () => {
    const { ticket } = await chamado();
    sessao(await usuario({ tenants: [[T_OUTRO, "owner"]] }), T_OUTRO);
    cookieStore["lf_admin_tenant"] = "leadforge";

    const lista = await ROTAS[0].rodar(ticket, "");
    const config = await ROTAS[12].rodar(ticket, "");

    expect([lista.status, config.status]).toEqual([403, 403]);
  });

  it("sem sessão: 401 em toda rota", async () => {
    const { ticket, anexo } = await chamado();
    sessao(null);

    for (const rota of ROTAS) {
      expect((await rota.rodar(ticket, anexo.id)).status, rota.nome).toBe(401);
    }
  });
});

// ---------------------------------------------------------------------------
// Quem TEM acesso continua tendo — inclusive o legado
// ---------------------------------------------------------------------------

describe("quem prova acesso continua operando, inclusive o legado", () => {
  const LISTA_E_DETALHE = [ROTAS[0], ROTAS[1]];

  const PERMITIDOS: [
    string,
    () => Promise<{ id: string; role: string }>,
    string?,
  ][] = [
    [
      "admin membro ativo do leadforge",
      () => usuario({ tenants: [["leadforge", "member"]] }),
      "leadforge",
    ],
    [
      "colaborador membro ativo do leadforge",
      () =>
        usuario({ role: "colaborador", tenants: [["leadforge", "member"]] }),
      "leadforge",
    ],
    [
      "admin LEGADO: nenhuma linha de vínculo, nunca",
      () => usuario({}),
      "leadforge",
    ],
    [
      "membro do leadforge E de outro tenant",
      () =>
        usuario({
          tenants: [
            ["leadforge", "member"],
            [T_OUTRO, "member"],
          ],
        }),
      "leadforge",
    ],
    [
      "Master, mesmo com o cookie apontando para outro tenant",
      () => usuario({ master: true, tenants: [[T_OUTRO, "owner"]] }),
      T_OUTRO,
    ],
  ];

  for (const [descricao, criarAtor, claim] of PERMITIDOS) {
    it(`${descricao}: lista e detalhe 200`, async () => {
      const { ticket, anexo } = await chamado();
      sessao(await criarAtor(), claim);
      cookieStore["lf_admin_tenant"] = T_OUTRO; // só vale para Master

      for (const rota of LISTA_E_DETALHE) {
        expect((await rota.rodar(ticket, anexo.id)).status, rota.nome).toBe(
          200,
        );
      }
    });
  }

  it("o nível de cada rota é o de antes: colaborador do leadforge não tria (403 por PAPEL)", async () => {
    const { ticket } = await chamado();
    sessao(
      await usuario({
        role: "colaborador",
        tenants: [["leadforge", "member"]],
      }),
      "leadforge",
    );

    const res = await ROTAS.find(
      (r) => r.nome === "GET projetos elegíveis",
    )!.rodar(ticket, "");

    expect(res.status).toBe(403);
  });

  it("admin do leadforge alcança uma rota de admin (projetos elegíveis)", async () => {
    const { ticket } = await chamado();
    sessao(await usuario({ tenants: [["leadforge", "member"]] }), "leadforge");

    const res = await ROTAS.find(
      (r) => r.nome === "GET projetos elegíveis",
    )!.rodar(ticket, "");

    expect(res.status).toBe(200);
  });

  it("o dono do leadforge lê e grava a configuração; o admin operacional não", async () => {
    const { ticket } = await chamado();
    const rotasDeConfiguracao = ROTAS.filter((r) => r.nivel === "dono");
    // Em sequência: chamadas concorrentes de getCurrentTenantId colidem no
    // import dinâmico de "@/auth" do Vitest (limitação do runner).
    const rodarTodas = async () => {
      const status: number[] = [];
      for (const r of rotasDeConfiguracao) {
        status.push((await r.rodar(ticket, "")).status);
      }
      return status;
    };

    sessao(await usuario({ tenants: [["leadforge", "owner"]] }), "leadforge");
    const dono = await rodarTodas();

    sessao(await usuario({ tenants: [["leadforge", "member"]] }), "leadforge");
    const operacional = await rodarTodas();

    expect(dono).toEqual([200, 200, 200, 200]);
    expect(operacional).toEqual([403, 403, 403, 403]);
    await prisma.ticketApproverConfig.deleteMany({
      where: { tenantId: "leadforge" },
    });
    await prisma.ticketNotificationConfig.deleteMany({
      where: { tenantId: "leadforge" },
    });
  });
});
