import { describe, expect, it } from "vitest";
import {
  lifecycleEmail,
  lifecycleEmailSubject,
  whatsappLink,
  type LifecycleEmailParams,
} from "./emails";
import {
  CUSTOMER_LIFECYCLE_STATES,
  type CustomerLifecycleState,
} from "./types";

const WHATSAPP = whatsappLink("5554994480488", "Olá!");
const PAY = "https://leadforgedigital.com.br/cobranca/tok-123";

function render(
  state: CustomerLifecycleState,
  overrides: Partial<LifecycleEmailParams> = {},
) {
  return lifecycleEmail({
    state,
    brandName: "LeadForge Digital",
    clientName: "Cliente Teste",
    productName: "LeadForge Flow",
    trialDays: 7,
    trialEndsOn: "15/10/2026",
    amount: 197,
    dueDate: "18/10/2026",
    paymentUrl: PAY,
    whatsappUrl: WHATSAPP,
    platformUrl: "https://app.exemplo.com/entrar",
    ...overrides,
  });
}

describe("assuntos — o texto definido para cada estado", () => {
  it.each([
    ["TRIAL", "Seu teste de 7 dias começou"],
    ["AWAITING_PAYMENT", "Seu período de teste terminou"],
    ["ACTIVE", "Pagamento confirmado — acesso ativo"],
    ["GRACE_PERIOD", "Identificamos uma pendência no pagamento"],
    [
      "READ_ONLY",
      "Pagamento em atraso: regularize para evitar a limitação do acesso",
    ],
    ["SUSPENDED", "Assinatura suspensa por falta de pagamento"],
    ["CANCELLED", "Sua assinatura foi encerrada"],
  ] as const)("%s → %s", (state, subject) => {
    expect(lifecycleEmailSubject(state, 7)).toBe(subject);
    expect(render(state).subject).toBe(subject);
  });

  it("o teste usa a duração real do pacote", () => {
    expect(lifecycleEmailSubject("TRIAL", 14)).toBe(
      "Seu teste de 14 dias começou",
    );
  });
});

describe("botão de cada e-mail", () => {
  it.each([
    ["TRIAL", "Tirar dúvidas no WhatsApp", "https://wa.me/"],
    ["AWAITING_PAYMENT", "Pagar agora", PAY],
    ["ACTIVE", "Acessar plataforma", "https://app.exemplo.com/entrar"],
    ["GRACE_PERIOD", "Regularizar pagamento", PAY],
    ["READ_ONLY", "Regularizar agora", PAY],
    ["SUSPENDED", "Reativar minha assinatura", PAY],
    ["CANCELLED", "Falar com atendimento", "https://wa.me/"],
  ] as const)("%s: %s", (state, label, href) => {
    const { html } = render(state);
    expect(html).toContain(label);
    expect(html).toContain(`href="${href}`);
  });

  it("WhatsApp vem do número configurado, nunca fixo no template", () => {
    expect(render("TRIAL").html).toContain("https://wa.me/5554994480488?text=");
  });

  it("ativo sem link de plataforma configurado: sem botão quebrado", () => {
    const { html } = render("ACTIVE", { platformUrl: null });
    expect(html).not.toContain("Acessar plataforma");
  });

  it("estado de pagamento sem link: cai no atendimento, nunca botão vazio", () => {
    const { html } = render("SUSPENDED", { paymentUrl: null });
    expect(html).not.toContain("Reativar minha assinatura");
    expect(html).toContain("Falar com atendimento");
  });
});

describe("restrição externa ainda manual (até o PR 4B)", () => {
  it("somente leitura comunica limitação PENDENTE, nunca aplicada", () => {
    const { subject, html } = render("READ_ONLY");
    const text = `${subject} ${html}`;
    expect(text).toContain("A limitação do seu acesso está pendente");
    expect(text).toContain("para evitar");
    expect(text).not.toMatch(/acesso foi limitado|foi limitado/i);
  });

  it("suspenso separa o fato (assinatura suspensa na LeadForge) da restrição pendente na plataforma", () => {
    const { subject, html } = render("SUSPENDED");
    const text = `${subject} ${html}`;
    expect(html).toContain("está suspensa na LeadForge Digital");
    expect(html).toContain(
      "A restrição do acesso à plataforma ainda está pendente",
    );
    expect(text).not.toMatch(/acesso (foi|está) suspenso|foi suspenso/i);
  });
});

describe("conteúdo", () => {
  it("fim do teste informa valor, vencimento e que o acesso será limitado", () => {
    const { html } = render("AWAITING_PAYMENT");
    expect(html).toContain("R$");
    expect(html).toContain("197,00");
    expect(html).toContain("18/10/2026");
    expect(html).toContain("o acesso será limitado");
  });

  it("escapa nome do cliente e do produto vindos do banco", () => {
    const { html } = render("TRIAL", {
      clientName: '<script>alert("x")</script>',
      productName: "Plano <b>",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("Plano <b>");
  });

  it("todos os estados renderizam sem custo interno nem chave", () => {
    for (const state of CUSTOMER_LIFECYCLE_STATES) {
      const { html } = render(state);
      expect(html).not.toMatch(/apiKey|secret|token=|Bearer/i);
    }
  });
});
