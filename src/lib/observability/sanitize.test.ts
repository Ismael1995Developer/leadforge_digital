import { describe, it, expect } from "vitest";
import {
  sanitizeString,
  sanitizeMessage,
  sanitizeContext,
  sanitizeStack,
} from "./sanitize";

describe("sanitizeString", () => {
  it("mascara CNPJ formatado e sem formatação", () => {
    expect(sanitizeString("CNPJ 12.345.678/0001-95 ativo")).toBe(
      "CNPJ [CNPJ] ativo",
    );
    expect(sanitizeString("12345678000195")).toBe("[CNPJ]");
  });

  it("mascara CPF sem confundir com CNPJ", () => {
    expect(sanitizeString("CPF 123.456.789-01")).toBe("CPF [CPF]");
    expect(sanitizeString("12345678901")).toBe("[CPF]");
  });

  it("mascara e-mail", () => {
    expect(sanitizeString("contato: joao.silva@empresa.com.br")).toBe(
      "contato: [EMAIL]",
    );
  });

  it("mascara telefone BR", () => {
    expect(sanitizeString("(11) 98765-4321")).toBe("[PHONE]");
    expect(sanitizeString("11987654321")).not.toContain("11987654321");
  });

  it("preserva texto sem PII", () => {
    expect(sanitizeString("pagamento aprovado")).toBe("pagamento aprovado");
  });
});

describe("sanitizeContext", () => {
  it("redige valores de chaves sensíveis inteiras, sem olhar o conteúdo", () => {
    const out = sanitizeContext({
      authorization: "Bearer abc123",
      Cookie: "session=xyz",
      password: "hunter2",
      accessToken: "tok_live_abc",
      refreshToken: "refresh_abc",
      clientSecret: "shh",
      normal: "valor comum",
    }) as Record<string, unknown>;

    expect(out.authorization).toBe("[REDACTED]");
    expect(out.Cookie).toBe("[REDACTED]");
    expect(out.password).toBe("[REDACTED]");
    expect(out.accessToken).toBe("[REDACTED]");
    expect(out.refreshToken).toBe("[REDACTED]");
    expect(out.clientSecret).toBe("[REDACTED]");
    expect(out.normal).toBe("valor comum");
  });

  it("mascara PII dentro de string em campo não sensível", () => {
    const out = sanitizeContext({
      note: "cliente CPF 123.456.789-01 confirmou",
    }) as Record<string, unknown>;
    expect(out.note).toBe("cliente CPF [CPF] confirmou");
  });

  it("nunca serializa payload bruto de webhook sem passar pela sanitização", () => {
    const webhookLike = {
      headers: { authorization: "Bearer secret", "content-type": "json" },
      body: { email: "user@example.com", amount: 100 },
    };
    const out = sanitizeContext(webhookLike) as Record<
      string,
      Record<string, unknown>
    >;
    expect(out.headers.authorization).toBe("[REDACTED]");
    expect(out.headers["content-type"]).toBe("json");
    expect(out.body.email).toBe("[EMAIL]");
    expect(out.body.amount).toBe(100);
  });

  it("trunca em profundidade excessiva", () => {
    const deep = { a: { b: { c: { d: { e: { f: "valor" } } } } } };
    const out = sanitizeContext(deep) as {
      a: { b: { c: { d: { e: unknown } } } };
    };
    expect(out.a.b.c.d.e).toBe("[TRUNCATED]");
  });

  it("limita tamanho de array", () => {
    const arr = Array.from({ length: 50 }, (_, i) => i);
    const out = sanitizeContext(arr) as unknown[];
    expect(out.length).toBe(20);
  });

  it("marca função/symbol como não serializável", () => {
    expect(sanitizeContext(() => {})).toBe("[UNSERIALIZABLE]");
  });

  it("preserva null, undefined, número, booleano e Date", () => {
    expect(sanitizeContext(null)).toBeNull();
    expect(sanitizeContext(undefined)).toBeUndefined();
    expect(sanitizeContext(42)).toBe(42);
    expect(sanitizeContext(true)).toBe(true);
    const d = new Date("2026-01-01T00:00:00.000Z");
    expect(sanitizeContext(d)).toBe(d.toISOString());
  });

  it("trunca string longa (~2 KB) dentro de metadata", () => {
    const out = sanitizeContext({ note: "a".repeat(5_000) }) as {
      note: string;
    };
    expect(out.note.length).toBeLessThan(5_000);
    expect(out.note.endsWith("...[TRUNCATED]")).toBe(true);
  });

  it("nunca deixa PII crua na sobra ao truncar valor de metadata perto do limite", () => {
    const filler = "x".repeat(1_990);
    const out = sanitizeContext({
      note: `${filler} CNPJ 12.345.678/0001-95 fim`,
    }) as { note: string };
    expect(out.note).not.toMatch(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/);
    expect(out.note).not.toContain("12.345.678/0001-95");
  });

  it("redige valor de chave sensível inteiro mesmo que gigante, sem processar nem truncar o conteúdo", () => {
    const hugeSecret = "s".repeat(50_000);
    const out = sanitizeContext({ apiToken: hugeSecret }) as {
      apiToken: string;
    };
    expect(out.apiToken).toBe("[REDACTED]");
  });
});

describe("sanitizeStack", () => {
  it("retorna undefined para stack ausente", () => {
    expect(sanitizeStack(undefined)).toBeUndefined();
  });

  it("trunca a mais de 20 linhas e sanitiza conteúdo", () => {
    const lines = Array.from(
      { length: 30 },
      (_, i) => `    at fn${i} (/app/file.ts:${i}:1)`,
    );
    const stack = `Error: falha com CPF 123.456.789-01\n${lines.join("\n")}`;
    const out = sanitizeStack(stack)!;
    expect(out.split("\n").length).toBe(20);
    expect(out).toContain("[CPF]");
    expect(out).not.toContain("123.456.789-01");
  });

  it("trunca stack muito longa (~16 KB) e mascara PII antes de cortar", () => {
    // Uma única linha gigante, sem quebras — o corte de 20 linhas não ajuda
    // aqui, só o corte por tamanho entra em ação.
    const huge = "x".repeat(20_000);
    const out = sanitizeStack(`Error: falha\n    ${huge}`)!;
    expect(out.length).toBeLessThan(20_000);
    expect(out.endsWith("...[TRUNCATED]")).toBe(true);
  });
});

describe("sanitizeMessage", () => {
  it("preserva mensagem curta sem PII", () => {
    expect(sanitizeMessage("pagamento aprovado")).toBe("pagamento aprovado");
  });

  it("trunca mensagem muito longa (~2 KB) com marcador", () => {
    const long = "a".repeat(5_000);
    const out = sanitizeMessage(long);
    expect(out.length).toBeLessThan(5_000);
    expect(out.endsWith("...[TRUNCATED]")).toBe(true);
  });

  it("nunca deixa PII crua na sobra ao truncar perto do limite de tamanho", () => {
    // CPF posicionado atravessando o ponto de corte de 2000 caracteres: se a
    // implementação truncasse ANTES de mascarar, o regex não reconheceria o
    // padrão cortado no meio e dígitos reais vazariam na saída.
    const filler = "x".repeat(1_990);
    const message = `${filler} CPF 123.456.789-01 fim da mensagem`;
    const out = sanitizeMessage(message);
    expect(out).not.toMatch(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/);
    expect(out).not.toContain("123.456.789-01");
  });
});
