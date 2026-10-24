/**
 * Configuração do e-mail de abertura contra o Postgres real.
 *
 * O que só aparece com banco: a configuração é ISOLADA por tenant e por
 * espaço, ficar sem configuração preserva o comportamento anterior, e — o
 * ponto que motivou uma tabela própria — gravar o e-mail de abertura NÃO
 * cria a linha de aprovação (a existência dela liga a exigência de
 * aprovação).
 *
 * Como rodar localmente:
 *   set -a; . ./.env.prospect.test.local; set +a
 *   npm run test -- tickets/notification-config.integration
 */

import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));

import { prisma } from "@backend/lib/prisma";
import { resolveApprovalMode } from "./approval-mode";
import { getApproverConfig } from "./approver-config";
import { getTicketForm } from "./form-config";
import {
  getTicketNotificationConfig,
  resolveOpeningRecipients,
  saveTicketNotificationConfig,
} from "./notification-config";

const SPACE = "myfamily";
const TENANT_A = "leadforge";
const TENANT_B = `outro-${randomUUID().slice(0, 8)}`;

async function limpar() {
  await prisma.ticketNotificationConfig.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] } },
  });
  await prisma.ticketApproverConfig.deleteMany({
    where: { tenantId: { in: [TENANT_A, TENANT_B] }, space: SPACE },
  });
}

beforeEach(async () => {
  await prisma.tenant.create({
    data: { id: TENANT_B, slug: TENANT_B, name: TENANT_B },
  });
  await limpar();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await limpar();
  await prisma.tenant.deleteMany({ where: { id: TENANT_B } });
});

describe("gravar e ler", () => {
  it("grava, lê e atualiza o e-mail do espaço", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "Atendimento@Empresa.com.br",
    });
    expect(await getTicketNotificationConfig(TENANT_A, SPACE)).toEqual({
      space: SPACE,
      newTicketEmail: "atendimento@empresa.com.br",
    });

    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "outro@empresa.com.br",
    });
    expect(
      (await getTicketNotificationConfig(TENANT_A, SPACE))?.newTicketEmail,
    ).toBe("outro@empresa.com.br");
    // Atualizar não cria uma segunda linha.
    expect(
      await prisma.ticketNotificationConfig.count({
        where: { tenantId: TENANT_A, space: SPACE },
      }),
    ).toBe(1);
  });

  it("limpar o campo volta ao padrão, sem apagar a linha à força", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "a@x.com",
    });
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "",
    });
    expect(
      (await getTicketNotificationConfig(TENANT_A, SPACE))?.newTicketEmail,
    ).toBeNull();
  });

  it("e-mail inválido NÃO grava nada", async () => {
    await expect(
      saveTicketNotificationConfig(TENANT_A, SPACE, {
        newTicketEmail: "a@x.com, b@y.com",
      }),
    ).rejects.toThrow(/único e-mail/i);
    expect(await getTicketNotificationConfig(TENANT_A, SPACE)).toBeNull();
  });

  it("registra quem alterou", async () => {
    const user = await prisma.user.create({
      data: {
        email: `${randomUUID()}@exemplo.test`,
        password: "x",
        name: "Dono",
      },
    });
    try {
      await saveTicketNotificationConfig(
        TENANT_A,
        SPACE,
        { newTicketEmail: "a@x.com" },
        user.id,
      );
      const row = await prisma.ticketNotificationConfig.findFirstOrThrow({
        where: { tenantId: TENANT_A, space: SPACE },
      });
      expect(row.updatedById).toBe(user.id);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});

describe("isolamento por tenant e por espaço", () => {
  it("a configuração de um tenant NUNCA é lida pelo outro", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "a@tenant-a.com",
    });

    expect(await getTicketNotificationConfig(TENANT_B, SPACE)).toBeNull();
    expect(
      (await getTicketNotificationConfig(TENANT_A, SPACE))?.newTicketEmail,
    ).toBe("a@tenant-a.com");
  });

  it("gravar no tenant B não toca o tenant A", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "a@tenant-a.com",
    });
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "b@tenant-b.com",
    });

    expect(
      (await getTicketNotificationConfig(TENANT_A, SPACE))?.newTicketEmail,
    ).toBe("a@tenant-a.com");
    expect(
      (await getTicketNotificationConfig(TENANT_B, SPACE))?.newTicketEmail,
    ).toBe("b@tenant-b.com");
  });

  it("o mesmo tenant, outro espaço: independente", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "a@x.com",
    });
    expect(await getTicketNotificationConfig(TENANT_A, "marketing")).toBeNull();
  });
});

describe("separado dos aprovadores", () => {
  it("gravar o e-mail de abertura NÃO cria a linha de aprovação", async () => {
    // O motivo de ser outra tabela: a existência de linha em
    // `TicketApproverConfig` significa "espaço configurou a aprovação" (a
    // ausência é o comportamento legado), e o default da coluna é EXIGIR.
    // Gravar o aviso ali ligaria a exigência sem ninguém ter escolhido.
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "a@x.com",
    });

    const aprovadores = await getApproverConfig(TENANT_A, SPACE);
    expect(aprovadores).toBeNull();
    expect(resolveApprovalMode(aprovadores)).toBe("LEGACY_EXPOSURE");
  });
});

describe("quem recebe — precedência", () => {
  const form = getTicketForm(SPACE)!;
  const formSemPadrao = { ...form, notifyEmails: [] };
  const formComPadrao = { ...form, notifyEmails: ["padrao@espaco.com"] };

  it("1º o e-mail cadastrado", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "cadastrado@x.com",
    });
    expect(
      await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao),
    ).toEqual({ to: ["cadastrado@x.com"], source: "CONFIG" });
  });

  it("2º o padrão do espaço — o que valia antes desta configuração existir", async () => {
    expect(
      await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao),
    ).toEqual({ to: ["padrao@espaco.com"], source: "SPACE_DEFAULT" });
  });

  it("limpar o cadastro volta ao padrão do espaço", async () => {
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: "cadastrado@x.com",
    });
    await saveTicketNotificationConfig(TENANT_A, SPACE, {
      newTicketEmail: null,
    });
    expect(
      (await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao)).source,
    ).toBe("SPACE_DEFAULT");
  });

  it("3º o remetente do SMTP — o último recurso que o comportamento anterior tinha", async () => {
    vi.stubEnv("SMTP_USER", "remetente@smtp.test");
    vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
    const r = await resolveOpeningRecipients(TENANT_A, SPACE, formSemPadrao);
    expect(r.source).toBe("SMTP_SENDER");
    expect(r.to).toHaveLength(1);
  });

  it("sem nada configurado e sem SMTP: ninguém — nunca inventa um destinatário", async () => {
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASS", "");
    vi.stubEnv("EMAIL_USER", "");
    vi.stubEnv("EMAIL_PASSWORD", "");
    expect(
      await resolveOpeningRecipients(TENANT_A, SPACE, formSemPadrao),
    ).toEqual({ to: [], source: "NONE" });
  });

  it("o cadastro de OUTRO tenant não vale para este", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "b@tenant-b.com",
    });
    const r = await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao);
    expect(r.to).not.toContain("b@tenant-b.com");
    expect(r.source).toBe("SPACE_DEFAULT");
  });
});

describe("tenant que NÃO é o padrão — sem fallback para endereço de plataforma", () => {
  // `notifyEmails` é fixo no código, por espaço, e o remetente do SMTP é
  // global: os dois pertencem a quem OPERA a plataforma. Para o tenant padrão
  // é a própria equipe (comprovadamente seguro); para qualquer outro seria
  // mandar dado de um cliente à caixa de outra organização.
  const form = getTicketForm(SPACE)!;
  const formComPadrao = { ...form, notifyEmails: ["operador@plataforma.test"] };

  it("sem cadastro próprio: NENHUM destinatário, mesmo com padrão do espaço no código", async () => {
    const r = await resolveOpeningRecipients(TENANT_B, SPACE, formComPadrao);
    expect(r).toEqual({ to: [], source: "NONE" });
  });

  it("sem cadastro próprio: nem o remetente global do SMTP", async () => {
    vi.stubEnv("SMTP_USER", "remetente-da-plataforma@smtp.test");
    vi.stubEnv("SMTP_PASS", "nao-e-senha-real");
    const semPadrao = { ...form, notifyEmails: [] };

    const r = await resolveOpeningRecipients(TENANT_B, SPACE, semPadrao);

    expect(r).toEqual({ to: [], source: "NONE" });
    expect(JSON.stringify(r)).not.toContain("remetente-da-plataforma");
  });

  it("com cadastro próprio: vale, e só ele", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });

    const r = await resolveOpeningRecipients(TENANT_B, SPACE, formComPadrao);

    expect(r).toEqual({ to: ["equipe@tenant-b.test"], source: "CONFIG" });
    expect(r.to).not.toContain("operador@plataforma.test");
  });

  it("limpar o cadastro NÃO faz o tenant cair no endereço da plataforma", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: null,
    });

    const r = await resolveOpeningRecipients(TENANT_B, SPACE, formComPadrao);

    expect(r).toEqual({ to: [], source: "NONE" });
  });

  it("o cadastro de um espaço não vale para outro espaço do MESMO tenant", async () => {
    await saveTicketNotificationConfig(TENANT_B, SPACE, {
      newTicketEmail: "equipe@tenant-b.test",
    });

    const r = await resolveOpeningRecipients(
      TENANT_B,
      "marketing",
      formComPadrao,
    );

    expect(r).toEqual({ to: [], source: "NONE" });
  });

  it("o tenant padrão segue com o legado — nada muda para a instalação atual", async () => {
    expect(
      (await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao)).source,
    ).toBe("SPACE_DEFAULT");
  });

  it("o 'tenant padrão' vem da configuração da instalação, não de um literal", async () => {
    // Se a instalação renomeia o tenant padrão (DEFAULT_TENANT_ID), o legado
    // acompanha — e "leadforge" deixa de ser especial.
    vi.stubEnv("DEFAULT_TENANT_ID", TENANT_B);

    const b = await resolveOpeningRecipients(TENANT_B, SPACE, formComPadrao);
    const a = await resolveOpeningRecipients(TENANT_A, SPACE, formComPadrao);

    expect(b.source).toBe("SPACE_DEFAULT");
    expect(a).toEqual({ to: [], source: "NONE" });
  });
});
