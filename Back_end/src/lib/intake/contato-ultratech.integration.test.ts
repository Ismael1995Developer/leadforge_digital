/**
 * Formulário de contato do site Ultratech → LeadForge (espaço solar).
 * Postgres de teste real; nenhum e-mail real nem Meta CAPI é chamado.
 *
 * Cobre a rota `/api/public/contato-ultratech` de ponta a ponta (autenticação,
 * validação, honeypot, gravação no espaço solar, mapa de serviço, e-mails
 * best-effort) e a regressão de `/api/public/servicos-ultratech`.
 */

import { randomUUID } from "crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@backend/lib/tracking/metaCapi", () => ({
  sendMetaCapiLeadEvent: vi.fn(),
}));

import { prisma } from "@backend/lib/prisma";
import { sendEmail } from "@backend/lib/email/sender";
import { sendMetaCapiLeadEvent } from "@backend/lib/tracking/metaCapi";
import {
  getFlowBoardStages,
  getServiceType,
} from "@backend/lib/projetos/config";
import { requireTestDatabaseUrl } from "../../../../test/guard-database";
import { POST as contatoRoute } from "@/app/api/public/contato-ultratech/route";
import { POST as servicoRoute } from "@/app/api/public/servicos-ultratech/route";
import {
  CONTATO_ULTRATECH_ORIGEM,
  SERVICO_CONTATO_PARA_CATALOGO,
} from "./contato-ultratech";

requireTestDatabaseUrl();

const TENANT = "leadforge";
const RUN = randomUUID().slice(0, 8);
const SECRET = `intake-${RUN}`;
const sendEmailMock = sendEmail as unknown as ReturnType<typeof vi.fn>;
const capiMock = sendMetaCapiLeadEvent as unknown as ReturnType<typeof vi.fn>;
const originalSecret = process.env.LEADFORGE_INTAKE_SECRET;

const emails: string[] = [];
let ipSeq = 0;

function email(tag: string) {
  const e = `ctu-${tag}-${RUN}@exemplo.test`;
  emails.push(e);
  return e;
}

function request(url: string, body: unknown, secret: string | null = SECRET) {
  ipSeq += 1;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `10.88.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`,
  };
  if (secret !== null) headers["x-intake-secret"] = secret;
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const contato = (body: unknown, secret?: string | null) =>
  contatoRoute(
    request("http://localhost/api/public/contato-ultratech", body, secret),
  );

function corpo(tag: string, extra: Record<string, unknown> = {}) {
  return {
    empresa: `Solar ${tag} Ltda`,
    responsavel: `Responsável ${tag}`,
    cargo: "Diretor",
    telefone: "(54) 99999-0000",
    email: email(tag),
    cpfCnpj: "11.222.333/0001-81",
    cidade: "Caxias do Sul",
    estado: "RS",
    tipoCliente: "Integrador",
    tipoServico: "Termografia Elétrica",
    potencia: "75",
    concessionaria: "RGE",
    descricaoProjeto: "Precisamos de termografia no quadro geral.\nUrgente.",
    lgpd: true,
    ...extra,
  };
}

async function clientesPorEmail(e: string) {
  return prisma.client.findMany({
    where: { tenantId: TENANT, email: e, deletedAt: null },
  });
}

beforeAll(() => {
  process.env.LEADFORGE_INTAKE_SECRET = SECRET;
});

beforeEach(() => {
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue(undefined);
  capiMock.mockClear();
});

afterAll(async () => {
  process.env.LEADFORGE_INTAKE_SECRET = originalSecret;
  const clients = await prisma.client.findMany({
    where: { tenantId: TENANT, email: { in: emails } },
    select: { id: true },
  });
  const ids = clients.map((c) => c.id);
  await prisma.project.deleteMany({ where: { clientId: { in: ids } } });
  await prisma.client.deleteMany({ where: { id: { in: ids } } });
});

describe("autenticação", () => {
  it("sem x-intake-secret ou com segredo errado → 401; sem segredo → 503", async () => {
    const body = corpo("auth");
    expect((await contato(body, null)).status).toBe(401);
    expect((await contato(body, "errado")).status).toBe(401);
    delete process.env.LEADFORGE_INTAKE_SECRET;
    try {
      expect((await contato(body)).status).toBe(503);
    } finally {
      process.env.LEADFORGE_INTAKE_SECRET = SECRET;
    }
    expect(await clientesPorEmail(body.email)).toHaveLength(0);
  });
});

describe("gravação no espaço solar", () => {
  it("cria Client LEAD e Project na 1ª etapa do fluxo do serviço, com todos os campos", async () => {
    const body = corpo("valido");
    const res = await contato(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const clients = await clientesPorEmail(body.email);
    expect(clients).toHaveLength(1);
    const [client] = clients;
    expect(client).toMatchObject({
      space: "solar",
      status: "LEAD",
      companyName: body.empresa,
      contactName: body.responsavel,
      whatsapp: body.telefone,
      cpfCnpj: body.cpfCnpj,
      personType: "PJ",
      city: "Caxias do Sul",
      state: "RS",
      segment: "Integrador",
    });

    const projects = await prisma.project.findMany({
      where: { clientId: client.id },
    });
    expect(projects).toHaveLength(1);
    const [project] = projects;
    const svc = getServiceType("termografia")!;
    expect(project).toMatchObject({
      space: "solar",
      flow: svc.flow,
      serviceType: "termografia",
      stage: getFlowBoardStages(svc.flow)[0].id,
      priority: "MEDIUM",
      title: `Contato: Termografia Elétrica — ${body.empresa}`,
    });
    const data = project.data as Record<string, unknown>;
    expect(data).toMatchObject({
      origem: CONTATO_ULTRATECH_ORIGEM,
      empresa: body.empresa,
      responsavel: body.responsavel,
      cargo: "Diretor",
      telefone: body.telefone,
      email: body.email,
      cpfCnpj: body.cpfCnpj,
      cidade: "Caxias do Sul",
      estado: "RS",
      tipoCliente: "Integrador",
      tipoServico: "Termografia Elétrica",
      potencia: "75",
      concessionaria: "RGE",
      descricaoProjeto: body.descricaoProjeto,
      lgpdAceito: true,
    });
    expect(new Date(String(data.recebidoEm)).getTime()).not.toBeNaN();
    expect(CONTATO_ULTRATECH_ORIGEM).toBe(
      "Site Ultratech (formulário de contato)",
    );

    // Nada no espaço marketing (CRM da LeadForge).
    expect(
      await prisma.client.count({
        where: { email: body.email, space: "marketing" },
      }),
    ).toBe(0);
    expect(
      await prisma.deal.count({
        where: { tenantId: TENANT, title: { contains: body.empresa } },
      }),
    ).toBe(0);
  });

  it("cada tipo de serviço cai no fluxo do mapa; desconhecido cai no fallback laudo", async () => {
    const casos = [
      ...Object.entries(SERVICO_CONTATO_PARA_CATALOGO),
      ["Outro", null],
      ["Algo que não existe", null],
    ] as const;
    for (const [rotulo, id] of casos) {
      const tag = `mapa-${rotulo.replace(/\W+/g, "").slice(0, 12)}`;
      const body = corpo(tag, { tipoServico: rotulo });
      expect((await contato(body)).status).toBe(200);
      const [client] = await clientesPorEmail(body.email);
      const project = await prisma.project.findFirstOrThrow({
        where: { clientId: client.id },
      });
      const flow = id ? getServiceType(id)!.flow : "laudo";
      expect(project.flow).toBe(flow);
      expect(project.stage).toBe(getFlowBoardStages(flow)[0].id);
      if (id) expect(project.serviceType).toBe(id);
    }
    expect(SERVICO_CONTATO_PARA_CATALOGO).toEqual({
      "Projeto Fotovoltaico": "microgeracao_fv",
      "SPDA e Aterramento": "projeto_spda",
      "Projeto Elétrico Industrial": "projeto_eletrico_industrial",
      "Aterramento e DPS": "projeto_aterramento",
      "Termografia Elétrica": "termografia",
      "Laudo de Engenharia Elétrica": "parecer_tecnico",
      "Consultoria Técnica": "parecer_tecnico",
    });
  });

  it("mesmo e-mail duas vezes: um Client só, sem sobrescrever o que já existe", async () => {
    const primeiro = corpo("duplo");
    expect((await contato(primeiro)).status).toBe(200);
    const [antes] = await clientesPorEmail(primeiro.email);
    // Campo que ficou vazio no cadastro existente é completado depois.
    await prisma.client.update({
      where: { id: antes.id },
      data: { segment: null },
    });

    const segundo = corpo("duplo", {
      email: primeiro.email,
      empresa: "Outra Empresa",
      responsavel: "Outra Pessoa",
      cidade: "Porto Alegre",
      tipoCliente: "Residencial",
    });
    expect((await contato(segundo)).status).toBe(200);

    const clients = await clientesPorEmail(primeiro.email);
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({
      companyName: primeiro.empresa,
      contactName: primeiro.responsavel,
      city: "Caxias do Sul",
      segment: "Residencial",
    });
    expect(
      await prisma.project.count({ where: { clientId: clients[0].id } }),
    ).toBe(2);
  });
});

describe("entrada inválida não grava nada", () => {
  it("lgpd ≠ true, e-mail inválido, campo faltando ou quebra de linha em campo curto → 400", async () => {
    const semEmpresa = corpo("sem-empresa") as Record<string, unknown>;
    delete semEmpresa.empresa;
    const invalidos = [
      corpo("lgpd-false", { lgpd: false }),
      corpo("lgpd-string", { lgpd: "true" }),
      corpo("email-ruim", { email: "nao-e-email" }),
      semEmpresa,
      corpo("quebra", { cargo: "Diretor\nBcc: alguem" }),
      corpo("longo", { telefone: "9".repeat(31) }),
    ];
    for (const body of invalidos) {
      const res = await contato(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Dados inválidos." });
    }
    for (const body of invalidos) {
      const e = (body as { email?: string }).email;
      if (e) expect(await clientesPorEmail(e)).toHaveLength(0);
    }
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("honeypot preenchido → { ok: true } e nada gravado", async () => {
    const body = corpo("honeypot", { website: "http://spam.exemplo.test" });
    const res = await contato(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await clientesPorEmail(body.email)).toHaveLength(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

describe("avisos", () => {
  it("confirmação ao cliente (marca Ultratech) e aviso à Ultratech, com HTML escapado", async () => {
    const body = corpo("emails", {
      empresa: `<img src=x onerror=alert(1)> ${RUN}`,
      descricaoProjeto: '<a href="https://phishing.exemplo.test">clique</a>',
    });
    expect((await contato(body)).status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    const [cliente, aviso] = sendEmailMock.mock.calls.map(
      (c) => c[0] as Record<string, string>,
    );
    expect(cliente).toMatchObject({
      to: body.email,
      senderProfile: "CONTACT",
      subject: "Contato recebido — Ultratech Sistemas",
    });
    expect(cliente.html).toContain("Ultratech Sistemas");
    expect(cliente.html).not.toContain("LeadForge");
    expect(aviso).toMatchObject({
      replyTo: body.email,
      senderProfile: "SUPPORT",
    });
    expect(aviso.to).toBe(
      process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com",
    );
    expect(aviso.html).not.toContain("<img src=x");
    expect(aviso.html).toContain("&lt;img src=x");
    expect(aviso.html).not.toContain('<a href="https://phishing');
  });

  it("falha de SMTP (rejeição ou erro síncrono) não impede o sucesso", async () => {
    sendEmailMock.mockRejectedValueOnce(new Error("SMTP fora"));
    sendEmailMock.mockImplementationOnce(() => {
      throw new Error("erro síncrono");
    });
    const body = corpo("smtp");
    const res = await contato(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await clientesPorEmail(body.email)).toHaveLength(1);
  });

  it("Meta CAPI da LeadForge nunca é chamada", async () => {
    expect((await contato(corpo("capi"))).status).toBe(200);
    expect(capiMock).not.toHaveBeenCalled();
  });
});

describe("regressão: /api/public/servicos-ultratech continua igual", () => {
  it("cria Client + Project com a origem do formulário de serviço", async () => {
    const e = email("servico");
    const res = await servicoRoute(
      request("http://localhost/api/public/servicos-ultratech", {
        nome: "Cliente Serviço",
        clientType: "integrador",
        whatsapp: "54999990000",
        email: e,
        servicoId: "termografia",
        servico: "Termografia",
        mensagem: "Olá",
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; projectId: string };
    expect(json.ok).toBe(true);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: json.projectId },
    });
    expect(project.serviceType).toBe("termografia");
    expect((project.data as Record<string, unknown>).origem).toBe(
      "Site Ultratech (formulário de serviço)",
    );
    const subjects = sendEmailMock.mock.calls.map(
      (c) => (c[0] as { subject: string }).subject,
    );
    expect(subjects[0]).toContain("recebida — Ultratech Sistemas");
  });
});
