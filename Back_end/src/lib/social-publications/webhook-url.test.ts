import { describe, it, expect, afterEach, vi } from "vitest";
import {
  isAllowedN8nWebhookUrl,
  resolveN8nWebhookAllowedDomain,
} from "./webhook-url";

const DOMAIN = "n8n.ismaelcode.dev.br";

describe("isAllowedN8nWebhookUrl", () => {
  it("aceita HTTPS no domínio exato configurado", () => {
    expect(
      isAllowedN8nWebhookUrl(`https://${DOMAIN}/webhook/abc`, DOMAIN),
    ).toBe(true);
  });

  it("aceita subdomínio do domínio configurado", () => {
    expect(
      isAllowedN8nWebhookUrl(`https://prod.${DOMAIN}/webhook/abc`, DOMAIN),
    ).toBe(true);
  });

  it("rejeita HTTP (não-HTTPS)", () => {
    expect(isAllowedN8nWebhookUrl(`http://${DOMAIN}/webhook/abc`, DOMAIN)).toBe(
      false,
    );
  });

  it("rejeita domínio diferente do configurado", () => {
    expect(isAllowedN8nWebhookUrl("https://evil.com/webhook", DOMAIN)).toBe(
      false,
    );
  });

  it("rejeita domínio parecido mas não-subdomínio real (ex.: evil-n8n.ismaelcode.dev.br.evil.com)", () => {
    expect(
      isAllowedN8nWebhookUrl(`https://${DOMAIN}.evil.com/webhook`, DOMAIN),
    ).toBe(false);
  });

  it("rejeita IP literal IPv4, mesmo com o domínio como querystring", () => {
    expect(
      isAllowedN8nWebhookUrl(`https://10.0.0.5/webhook?host=${DOMAIN}`, DOMAIN),
    ).toBe(false);
  });

  it("rejeita IP literal IPv6", () => {
    expect(isAllowedN8nWebhookUrl("https://[::1]/webhook", DOMAIN)).toBe(false);
  });

  it("rejeita localhost", () => {
    expect(isAllowedN8nWebhookUrl("https://localhost/webhook", DOMAIN)).toBe(
      false,
    );
  });

  it("rejeita URL malformada sem lançar", () => {
    expect(isAllowedN8nWebhookUrl("not-a-url", DOMAIN)).toBe(false);
  });

  it("rejeita quando allowedDomain não está configurado (falha fechado)", () => {
    expect(isAllowedN8nWebhookUrl(`https://${DOMAIN}/webhook`, "")).toBe(false);
    expect(isAllowedN8nWebhookUrl(`https://${DOMAIN}/webhook`, undefined)).toBe(
      false,
    );
  });
});

describe("resolveN8nWebhookAllowedDomain", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("usa N8N_WEBHOOK_ALLOWED_DOMAIN quando configurado explicitamente", () => {
    vi.stubEnv("N8N_WEBHOOK_ALLOWED_DOMAIN", "explicito.com.br");
    vi.stubEnv("N8N_BASE_URL", `https://${DOMAIN}`);
    expect(resolveN8nWebhookAllowedDomain()).toBe("explicito.com.br");
  });

  it("deriva do hostname de N8N_BASE_URL quando o explícito não está setado", () => {
    vi.stubEnv("N8N_WEBHOOK_ALLOWED_DOMAIN", "");
    vi.stubEnv("N8N_BASE_URL", `https://${DOMAIN}/algum/path`);
    expect(resolveN8nWebhookAllowedDomain()).toBe(DOMAIN);
  });

  it("devolve undefined quando nenhuma das duas está configurada", () => {
    vi.stubEnv("N8N_WEBHOOK_ALLOWED_DOMAIN", "");
    vi.stubEnv("N8N_BASE_URL", "");
    expect(resolveN8nWebhookAllowedDomain()).toBeUndefined();
  });

  it("devolve undefined (sem lançar) se N8N_BASE_URL for uma URL inválida", () => {
    vi.stubEnv("N8N_WEBHOOK_ALLOWED_DOMAIN", "");
    vi.stubEnv("N8N_BASE_URL", "not-a-url");
    expect(resolveN8nWebhookAllowedDomain()).toBeUndefined();
  });
});
