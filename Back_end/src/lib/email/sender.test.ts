/**
 * `emailTemplates.contactForm`/`contactConfirmation` são construção pura de
 * string (nenhum SMTP envolvido aqui — `sendEmail`/nodemailer não são
 * chamados por essas funções). Cobre o hardening de HTML injection do
 * formulário público (Etapa 3.0A #2): valores vindos do visitante são
 * escapados antes de entrar no HTML; a estrutura do template (escrita pelo
 * próprio sistema) continua HTML normal, nunca escapada.
 *
 * O envio em si é testado com um transporte falso injetado
 * (`createEmailSender`): sucesso e falha sem rede e sem credencial. A
 * instância da aplicação, sem mock, é barrada pela trava de teste
 * (`smtp-guard.ts`) — e isso também é verificado aqui.
 */
import { inspect } from "node:util";
import { afterEach, describe, it, expect, vi } from "vitest";
import type { EmailConfig } from "./config";
import {
  createEmailSender,
  emailTemplates,
  ensureEmailTransportReady,
  sanitizeSmtpError,
  sendEmail,
  type EmailTransport,
} from "./sender";
import { takeSmtpGuardAttempts } from "../../../../test/guard-smtp";

describe("emailTemplates.contactForm — escaping de valores externos", () => {
  it("nome com <img onerror=...> vira texto, nunca uma tag real", () => {
    const html = emailTemplates.contactForm({
      nome: '<img src=x onerror="alert(1)">',
      email: "visitante@example.com",
      servico: "sites",
      mensagem: "mensagem normal",
    });

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("mensagem com <script> vira texto, nunca markup executável", () => {
    const html = emailTemplates.contactForm({
      nome: "Visitante",
      email: "visitante@example.com",
      servico: "sites",
      mensagem: "<script>alert(1)</script>",
    });

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("&, <, >, aspas em qualquer campo externo são escapados", () => {
    const html = emailTemplates.contactForm({
      nome: `Nome & "Sobrenome" <teste>`,
      email: "visitante@example.com",
      telefone: `11 "999" & <998>`,
      servico: `Site & App <Mobile>`,
      mensagem: `Preço: R$ 100 & "condições" <especiais>`,
    });

    expect(html).toContain("Nome &amp; &quot;Sobrenome&quot; &lt;teste&gt;");
    expect(html).toContain("11 &quot;999&quot; &amp; &lt;998&gt;");
    expect(html).toContain("Site &amp; App &lt;Mobile&gt;");
    expect(html).toContain(
      "Preço: R$ 100 &amp; &quot;condições&quot; &lt;especiais&gt;",
    );
  });

  it("quebra de linha da mensagem é preservada (continua legível — white-space: pre-wrap)", () => {
    const html = emailTemplates.contactForm({
      nome: "Visitante",
      email: "visitante@example.com",
      servico: "sites",
      mensagem: "Primeira linha\nSegunda linha\nTerceira linha",
    });

    expect(html).toContain("Primeira linha\nSegunda linha\nTerceira linha");
    expect(html).toContain("white-space: pre-wrap");
  });

  it("template interno (estrutura escrita pelo sistema) continua HTML normal, não escapado", () => {
    const html = emailTemplates.contactForm({
      nome: "Visitante",
      email: "visitante@example.com",
      servico: "sites",
      mensagem: "mensagem normal",
    });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain(
      '<table style="width: 100%; border-collapse: collapse;">',
    );
    expect(html).toContain(
      '<div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">',
    );
  });

  it("telefone ausente continua omitindo a linha (comportamento inalterado)", () => {
    const html = emailTemplates.contactForm({
      nome: "Visitante",
      email: "visitante@example.com",
      servico: "sites",
      mensagem: "mensagem normal",
    });

    expect(html).not.toContain("Telefone:");
  });

  it("telefone com HTML embutido também é escapado quando presente", () => {
    const html = emailTemplates.contactForm({
      nome: "Visitante",
      email: "visitante@example.com",
      telefone: "<b>11999998888</b>",
      servico: "sites",
      mensagem: "mensagem normal",
    });

    expect(html).not.toContain("<b>11999998888</b>");
    expect(html).toContain("&lt;b&gt;11999998888&lt;/b&gt;");
  });
});

/** Configuração falsa: nada daqui existe fora deste arquivo. */
const CONFIG: EmailConfig = {
  host: "smtp.provedor-falso.test",
  port: 465,
  secure: true,
  auth: { user: "remetente@provedor-falso.test", pass: "senha-falsa-9f3a" },
  from: { name: "LeadForge", address: "contato@provedor-falso.test" },
};

/** Transporte falso: os dois métodos que o sender usa, sem rede. */
function transporteFalso(over: Partial<EmailTransport> = {}) {
  return {
    verify: vi.fn<EmailTransport["verify"]>().mockResolvedValue(true),
    sendMail: vi
      .fn<EmailTransport["sendMail"]>()
      .mockResolvedValue({ messageId: "<falso-1@teste>" }),
    ...over,
  };
}

function senderCom(transporte: EmailTransport) {
  return createEmailSender({
    getConfig: () => CONFIG,
    createTransport: () => transporte,
  });
}

describe("ensureReady — warmup fora da transação (revisão final PR #266, blocker 6)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("transporte conecta: devolve { ready: true }, sem lançar", async () => {
    const t = transporteFalso();

    expect(await senderCom(t).ensureReady()).toEqual({ ready: true });
    expect(t.verify).toHaveBeenCalledTimes(1);
  });

  it("SMTP indisponível (verify falha): devolve { ready: false, error }, sem lançar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = transporteFalso({
      verify: vi
        .fn()
        .mockRejectedValue(new Error("connect ECONNREFUSED 1.2.3.4:465")),
    });

    const result = await senderCom(t).ensureReady();

    expect(result.ready).toBe(false);
    if (!result.ready) expect(result.error).toBeTruthy();
  });

  it("SMTP_USER/SMTP_PASS ausentes (getConfig lança antes do verify): devolve { ready: false, error }, sem lançar", async () => {
    const createTransport = vi.fn();
    const sender = createEmailSender({
      getConfig: () => {
        throw new Error(
          "Configurações de e-mail não encontradas. Configure SMTP_USER e SMTP_PASS nas variáveis de ambiente.",
        );
      },
      createTransport,
    });

    expect((await sender.ensureReady()).ready).toBe(false);
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("o transporte aquecido é reaproveitado: um verify só, por mais envios que venham", async () => {
    const t = transporteFalso();
    const sender = senderCom(t);

    await sender.ensureReady();
    await sender.sendEmail({ to: "a@cliente.test", subject: "1", html: "1" });
    await sender.sendEmail({ to: "a@cliente.test", subject: "2", html: "2" });

    expect(t.verify).toHaveBeenCalledTimes(1);
    expect(t.sendMail).toHaveBeenCalledTimes(2);
  });
});

describe("sendEmail — transporte falso injetado", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sucesso: devolve o messageId e monta a mensagem como o SMTP a receberia", async () => {
    const t = transporteFalso();

    const r = await senderCom(t).sendEmail({
      to: ["a@cliente.test", "b@cliente.test"],
      subject: "Assunto",
      html: "<p>Olá &amp; tchau</p>",
    });

    expect(r).toEqual({ success: true, messageId: "<falso-1@teste>" });
    expect(t.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: "LeadForge", address: "contato@provedor-falso.test" },
        to: "a@cliente.test, b@cliente.test",
        subject: "Assunto",
        text: "Olá & tchau",
        replyTo: "contato@provedor-falso.test",
      }),
    );
  });

  it("recusa do provedor: { success: false, error } — nunca lança", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = transporteFalso({
      sendMail: vi
        .fn()
        .mockRejectedValue(
          Object.assign(
            new Error("Message failed: 550 5.1.1 mailbox unavailable"),
            { code: "EENVELOPE", responseCode: 550 },
          ),
        ),
    });

    const r = await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "s",
      html: "h",
    });

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/550 5\.1\.1 mailbox unavailable/);
  });

  it("conexão recusada (verify): { success: false } e o envio nem é tentado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = transporteFalso({
      verify: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    });

    const r = await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "s",
      html: "h",
    });

    expect(r).toEqual({
      success: false,
      error: "Não foi possível conectar ao servidor de e-mail",
    });
    expect(t.sendMail).not.toHaveBeenCalled();
  });
});

describe("logs SMTP e erro devolvido — sanitizados", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Erro como o provedor devolve: ecoa usuário, senha e destinatário. */
  const erroCru = () =>
    Object.assign(
      new Error(
        `Invalid login: 535 5.7.8 authentication failed for ${CONFIG.auth.user} ` +
          `pass=${CONFIG.auth.pass} rcpt=cliente.secreto@empresa.test`,
      ),
      {
        code: "EAUTH",
        responseCode: 535,
        response: `535 5.7.8 ${CONFIG.auth.user} ${CONFIG.auth.pass}`,
        command: "AUTH PLAIN",
      },
    );

  const PROIBIDOS = [
    CONFIG.auth.pass,
    CONFIG.auth.user,
    "cliente.secreto",
    "AUTH PLAIN",
  ];

  it("falha no envio: nem o console nem quem chamou recebem senha, usuário ou e-mail", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = transporteFalso({
      sendMail: vi.fn().mockRejectedValue(erroCru()),
    });

    const r = await senderCom(t).sendEmail({
      to: "x@cliente.test",
      subject: "s",
      html: "h",
    });

    // `inspect` mostra mensagem, stack e propriedades de um Error — pegaria o
    // erro cru se alguém voltasse a logá-lo inteiro.
    const tudo = inspect({ r, log: log.mock.calls }, { depth: 6 });
    for (const proibido of PROIBIDOS) {
      expect(tudo, proibido).not.toContain(proibido);
    }
    // O diagnóstico continua: o texto do provedor, sem o segredo, e os códigos.
    expect(r.error).toMatch(/535 5\.7\.8 authentication failed/);
    expect(log.mock.calls).toEqual([
      [
        "Erro ao enviar e-mail:",
        expect.stringContaining("[REDACTED]"),
        { code: "EAUTH", responseCode: 535 },
      ],
    ]);
  });

  it("falha na conexão (verify): o log também sai limpo", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = transporteFalso({ verify: vi.fn().mockRejectedValue(erroCru()) });

    const r = await senderCom(t).ensureReady();

    const tudo = inspect({ r, log: log.mock.calls }, { depth: 6 });
    for (const proibido of PROIBIDOS) {
      expect(tudo, proibido).not.toContain(proibido);
    }
    expect(log.mock.calls[0][0]).toBe("❌ Erro ao verificar conexão SMTP:");
  });

  it("sanitizeSmtpError: sem config (credencial nem lida ainda), ainda mascara e-mail", () => {
    expect(
      sanitizeSmtpError(new Error("550 rejected <cliente@empresa.test>")),
    ).toBe("550 rejected <[EMAIL]>");
    expect(sanitizeSmtpError("texto")).toBe("texto");
    expect(sanitizeSmtpError(42)).toBe("Erro desconhecido ao enviar e-mail");
  });
});

describe("instância da aplicação num teste — a trava vale sem mock nenhum", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sendEmail real: recusa ANTES de criar o transporte, e diz por quê", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const r = await sendEmail({
      to: "x@cliente.test",
      subject: "s",
      html: "h",
    });

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Envio SMTP real bloqueado em teste/);
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "transport", target: "127.0.0.1:1" },
    ]);
  });

  it("ensureEmailTransportReady real: { ready: false }, sem lançar", async () => {
    const r = await ensureEmailTransportReady();

    expect(r.ready).toBe(false);
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "transport", target: "127.0.0.1:1" },
    ]);
  });
});

describe("sendEmail — senderProfile / From header (Etapa 6)", () => {
  const ALIAS_ENV_KEYS = [
    "EMAIL_ALIAS_CONTACT",
    "EMAIL_ALIAS_UPDATES",
    "EMAIL_ALIAS_FINANCE",
    "EMAIL_ALIAS_NO_REPLY",
    "EMAIL_ALIAS_PROPOSALS",
    "EMAIL_ALIAS_SUPPORT",
  ] as const;

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ALIAS_ENV_KEYS) delete process.env[key];
  });

  it.each([
    ["SUPPORT", "EMAIL_ALIAS_SUPPORT", "suporte@lf.test", "LeadForge Suporte"],
    [
      "UPDATES",
      "EMAIL_ALIAS_UPDATES",
      "atualizacoes@lf.test",
      "LeadForge Atualizações",
    ],
    [
      "FINANCE",
      "EMAIL_ALIAS_FINANCE",
      "financeiro@lf.test",
      "LeadForge Financeiro",
    ],
    [
      "PROPOSALS",
      "EMAIL_ALIAS_PROPOSALS",
      "propostas@lf.test",
      "LeadForge Propostas",
    ],
    ["CONTACT", "EMAIL_ALIAS_CONTACT", "contato@lf.test", "LeadForge Digital"],
    [
      "NO_REPLY",
      "EMAIL_ALIAS_NO_REPLY",
      "no-reply@lf.test",
      "LeadForge Digital",
    ],
  ] as const)(
    "%s resolve alias no From (objeto name/address)",
    async (profile, envKey, address, displayName) => {
      process.env[envKey] = address;
      const t = transporteFalso();
      await senderCom(t).sendEmail({
        to: "a@cliente.test",
        subject: "s",
        html: "h",
        senderProfile: profile,
      });
      const mail = vi.mocked(t.sendMail).mock.calls[0][0];
      expect(mail.from).toEqual({ name: displayName, address });
      expect(mail).not.toHaveProperty("envelope");
      expect(JSON.stringify(mail)).not.toContain(CONFIG.auth.pass);
      expect(JSON.stringify(mail)).not.toContain(CONFIG.auth.user);
    },
  );

  it("SUPPORT + replyTo explícito: From alias; Reply-To não vira o alias", async () => {
    process.env.EMAIL_ALIAS_SUPPORT = "suporte@lf.test";
    const t = transporteFalso();
    await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "s",
      html: "h",
      senderProfile: "SUPPORT",
      replyTo: "solicitante@x.test",
    });
    expect(t.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: { name: "LeadForge Suporte", address: "suporte@lf.test" },
        replyTo: "solicitante@x.test",
      }),
    );
    expect(vi.mocked(t.sendMail).mock.calls[0][0]).not.toHaveProperty(
      "envelope",
    );
  });

  it("alias ausente → EMAIL_FROM da config; replyTo legado = from.address", async () => {
    const t = transporteFalso();
    await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "s",
      html: "h",
      senderProfile: "UPDATES",
    });
    expect(t.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: {
          name: "LeadForge",
          address: "contato@provedor-falso.test",
        },
        replyTo: "contato@provedor-falso.test",
      }),
    );
  });

  it("profile inválido → From legado; sem envelope; sem from livre no body", async () => {
    const t = transporteFalso();
    await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "s",
      html: "h",
      senderProfile: "SPOOF" as never,
    });
    expect(t.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: {
          name: "LeadForge",
          address: "contato@provedor-falso.test",
        },
      }),
    );
    expect(vi.mocked(t.sendMail).mock.calls[0][0]).not.toHaveProperty(
      "envelope",
    );
  });
});

describe("sendEmail — anti header injection (checkpoint Central)", () => {
  it("recusa subject com CR/LF antes do transporte", async () => {
    const t = transporteFalso();
    const r = await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "Assunto\r\nBcc: evil@x.test",
      html: "<p>ok</p>",
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Assunto inválido/);
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it("recusa replyTo com CR/LF antes do transporte", async () => {
    const t = transporteFalso();
    const r = await senderCom(t).sendEmail({
      to: "a@cliente.test",
      subject: "ok",
      html: "<p>ok</p>",
      replyTo: "a@x.test\nBcc: evil@y.test",
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Reply-To inválido/);
    expect(t.sendMail).not.toHaveBeenCalled();
  });
});

describe("emailTemplates.contactConfirmation — escaping de valores externos", () => {
  it("nome com <script> vira texto, nunca markup executável", () => {
    const html = emailTemplates.contactConfirmation({
      nome: "<script>alert(1)</script>",
    });

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("template interno continua HTML normal, não escapado", () => {
    const html = emailTemplates.contactConfirmation({ nome: "Visitante" });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Mensagem Recebida! ✅");
  });
});
