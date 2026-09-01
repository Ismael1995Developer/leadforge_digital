/**
 * `emailTemplates.contactForm`/`contactConfirmation` são construção pura de
 * string (nenhum SMTP envolvido aqui — `sendEmail`/nodemailer não são
 * chamados por essas funções). Cobre o hardening de HTML injection do
 * formulário público (Etapa 3.0A #2): valores vindos do visitante são
 * escapados antes de entrar no HTML; a estrutura do template (escrita pelo
 * próprio sistema) continua HTML normal, nunca escapada.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { emailTemplates } from "./sender";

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

describe("ensureEmailTransportReady — warmup fora da transação (revisão final PR #266, blocker 6)", () => {
  afterEach(() => {
    vi.doUnmock("leadforge-nodemailer");
    vi.doUnmock("./config");
    vi.resetModules();
  });

  it("transporter conecta: devolve { ready: true }, sem lançar", async () => {
    // O `import { emailTemplates } from "./sender"` estático no topo deste
    // arquivo já carrega (e cacheia) `./sender`/`./config` reais antes de
    // qualquer teste rodar — sem resetar o registro de módulos aqui, o
    // `vi.doMock` abaixo não teria efeito no 1º teste deste describe.
    vi.resetModules();
    vi.doMock("leadforge-nodemailer", () => ({
      default: {
        createTransport: () => ({
          verify: vi.fn().mockResolvedValue(true),
          sendMail: vi.fn(),
        }),
      },
    }));
    vi.doMock("./config", () => ({
      getEmailConfig: () => ({
        host: "smtp.example.com",
        port: 465,
        secure: true,
        auth: { user: "user@example.com", pass: "secret" },
        from: { name: "LeadForge", address: "contato@example.com" },
      }),
    }));

    const { ensureEmailTransportReady } = await import("./sender");
    const result = await ensureEmailTransportReady();
    expect(result).toEqual({ ready: true });
  });

  it("SMTP indisponível (verify falha): devolve { ready: false, error }, sem lançar", async () => {
    vi.resetModules();
    vi.doMock("leadforge-nodemailer", () => ({
      default: {
        createTransport: () => ({
          verify: vi
            .fn()
            .mockRejectedValue(new Error("connect ECONNREFUSED 1.2.3.4:465")),
          sendMail: vi.fn(),
        }),
      },
    }));
    vi.doMock("./config", () => ({
      getEmailConfig: () => ({
        host: "smtp.example.com",
        port: 465,
        secure: true,
        auth: { user: "user@example.com", pass: "secret" },
        from: { name: "LeadForge", address: "contato@example.com" },
      }),
    }));

    const { ensureEmailTransportReady } = await import("./sender");
    const result = await ensureEmailTransportReady();
    expect(result.ready).toBe(false);
    if (!result.ready) {
      expect(result.error).toBeTruthy();
    }
  });

  it("SMTP_USER/SMTP_PASS ausentes (getEmailConfig lança antes do verify): devolve { ready: false, error }, sem lançar", async () => {
    vi.resetModules();
    vi.doMock("leadforge-nodemailer", () => ({
      default: { createTransport: vi.fn() },
    }));
    vi.doMock("./config", () => ({
      getEmailConfig: () => {
        throw new Error(
          "Configurações de e-mail não encontradas. Configure SMTP_USER e SMTP_PASS nas variáveis de ambiente.",
        );
      },
    }));

    const { ensureEmailTransportReady } = await import("./sender");
    const result = await ensureEmailTransportReady();
    expect(result.ready).toBe(false);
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
