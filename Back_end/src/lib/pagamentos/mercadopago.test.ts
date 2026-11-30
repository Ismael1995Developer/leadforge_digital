import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import {
  isMercadoPagoNotFound,
  mercadoPagoAddress,
  mercadoPagoExternalReference,
  mercadoPagoIdempotencyKey,
  mercadoPagoItemExternalCode,
  mercadoPagoOrderDescription,
  normalizedIdentification,
  parsePhone,
  verifyMercadoPagoWebhook,
} from "./mercadopago";

describe("mercadoPagoExternalReference", () => {
  it("normaliza a referência da Invoice exatamente como a Orders API recebe", () => {
    expect(mercadoPagoExternalReference("invoice:inv-123")).toBe(
      "invoiceinv-123",
    );
  });

  // Bug-007: `sitepkgcheckout:<clientId>:<sitePackageId>` normalizado tem 65
  // caracteres e a Orders API aceita no máximo 64. Os ids ficam no fim.
  it("nunca passa de 64 caracteres e preserva os ids do fim", () => {
    const clientId = "cmhf3k2x10000abcd1234efgh";
    const sitePackageId = "cmhf3k2x10001wxyz5678ijkl";
    const ref = mercadoPagoExternalReference(
      `sitepkgcheckout:${clientId}:${sitePackageId}`,
    );
    expect(ref).toHaveLength(64);
    expect(ref?.endsWith(`${clientId}${sitePackageId}`)).toBe(true);
    expect(
      mercadoPagoExternalReference(`invoice:${clientId}`)?.length,
    ).toBeLessThan(64);
  });
});

describe("mercadoPagoOrderDescription", () => {
  it("corta em 150 caracteres, o máximo da Orders API (a rota aceita 255)", () => {
    const longa = "Mensalidade de gestão de tráfego ".repeat(8);
    expect(longa.length).toBeGreaterThan(150);
    expect(mercadoPagoOrderDescription(longa)).toHaveLength(150);
  });

  it("mantém a descrição curta e usa um padrão quando vem vazia", () => {
    expect(mercadoPagoOrderDescription("Setup do site")).toBe("Setup do site");
    expect(mercadoPagoOrderDescription("   ")).toBe("Pagamento");
    expect(mercadoPagoOrderDescription(undefined)).toBe("Pagamento");
  });
});

describe("mercadoPagoItemExternalCode", () => {
  it("usa a referência normalizada como código do item", () => {
    expect(mercadoPagoItemExternalCode("invoice:inv-123")).toBe(
      "invoiceinv-123",
    );
  });

  // Bug-007: `invoice:<cuid>` normalizado tem 32 caracteres e a Orders API
  // recusa a order inteira acima de 30 ("length must be <= 30, but got 32").
  it("nunca passa de 30 caracteres; com id real fica só o id da fatura", () => {
    const cuid = "cmhf3k2x10000abcd1234efgh";
    expect(cuid).toHaveLength(25);
    expect(mercadoPagoItemExternalCode(`invoice:${cuid}`)).toBe(cuid);
    const token = crypto.randomUUID();
    expect(mercadoPagoItemExternalCode(token).length).toBeLessThanOrEqual(30);
    expect(mercadoPagoItemExternalCode("x".repeat(120))).toHaveLength(30);
  });

  it("sem referência, usa um código fixo (o campo nunca vai vazio)", () => {
    expect(mercadoPagoItemExternalCode(undefined)).toBe("servico");
    expect(mercadoPagoItemExternalCode(":::")).toBe("servico");
  });
});

describe("mercadoPagoAddress", () => {
  it("manda a sigla da UF, nunca o nome por extenso", () => {
    expect(
      mercadoPagoAddress({
        city: "Caxias do Sul",
        state: "Rio Grande do Sul",
      }).state,
    ).toBe("RS");
    expect(mercadoPagoAddress({ state: "rs" }).state).toBe("RS");
  });

  it("omite state quando o texto não é uma UF", () => {
    expect(
      mercadoPagoAddress({ state: "Brasil", city: "Caxias" }).state,
    ).toBeUndefined();
  });
});

describe("mercadoPagoIdempotencyKey", () => {
  it("reutiliza a chave determinada pelo backend para a mesma tentativa", () => {
    expect(
      mercadoPagoIdempotencyKey({ idempotencyKey: "attempt-stable-key" }),
    ).toBe("attempt-stable-key");
  });
});

// Assina um manifesto como o Mercado Pago faz (data.id em minúsculas quando
// alfanumérico), pra montar um x-signature válido nos testes.
function signWebhook(opts: {
  secret: string;
  dataId: string;
  xRequestId: string;
  ts: string;
}): string {
  const manifest = `id:${opts.dataId.toLowerCase()};request-id:${opts.xRequestId};ts:${opts.ts};`;
  const v1 = crypto
    .createHmac("sha256", opts.secret)
    .update(manifest)
    .digest("hex");
  return `ts=${opts.ts},v1=${v1}`;
}

describe("verifyMercadoPagoWebhook", () => {
  const secret = "test_webhook_secret";
  const xRequestId = "req-abc-123";
  const ts = "1789000000";
  // data.id da Orders API — alfanumérico com MAIÚSCULAS (o caso que quebrava).
  const ordersId = "ORD01KXPMS00F1DSQJBX4QMTMKZD0";

  it("valida assinatura de webhook da Orders API (data.id com maiúsculas)", () => {
    const xSignature = signWebhook({
      secret,
      dataId: ordersId,
      xRequestId,
      ts,
    });
    expect(
      verifyMercadoPagoWebhook({
        secret,
        xSignature,
        xRequestId,
        dataId: ordersId,
      }),
    ).toBe(true);
  });

  it("rejeita quando a assinatura foi feita com outro segredo", () => {
    const xSignature = signWebhook({
      secret: "segredo_errado",
      dataId: ordersId,
      xRequestId,
      ts,
    });
    expect(
      verifyMercadoPagoWebhook({
        secret,
        xSignature,
        xRequestId,
        dataId: ordersId,
      }),
    ).toBe(false);
  });

  it("valida id numérico (API clássica) — lowercase é no-op", () => {
    const numericId = "123456789";
    const xSignature = signWebhook({
      secret,
      dataId: numericId,
      xRequestId,
      ts,
    });
    expect(
      verifyMercadoPagoWebhook({
        secret,
        xSignature,
        xRequestId,
        dataId: numericId,
      }),
    ).toBe(true);
  });

  it("desliga a validação quando não há segredo configurado", () => {
    expect(
      verifyMercadoPagoWebhook({
        secret: "",
        xSignature: null,
        xRequestId: null,
        dataId: ordersId,
      }),
    ).toBe(true);
  });
});

describe("normalizedIdentification", () => {
  it("aceita CPF válido e limpa a máscara", () => {
    expect(normalizedIdentification("CPF", "123.456.789-09")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("aceita CNPJ válido", () => {
    expect(normalizedIdentification("CNPJ", "11.222.333/0001-81")).toEqual({
      type: "CNPJ",
      number: "11222333000181",
    });
  });

  it("rejeita CNPJ com dígito verificador inválido (o bug do Pix da cobrança)", () => {
    // Este CNPJ tem DV errado — em produção fazia a Orders API do MP recusar
    // com `processing_error`. Agora é omitido em vez de quebrar o Pix.
    expect(normalizedIdentification("CNPJ", "20031385000125")).toBeNull();
  });

  it("rejeita CPF inválido (repetido) e incompleto", () => {
    expect(normalizedIdentification("CPF", "00000000000")).toBeNull();
    expect(normalizedIdentification("CPF", "123")).toBeNull();
  });

  it("deriva o tipo pelo tamanho: CPF válido rotulado como CNPJ ainda vai correto", () => {
    expect(normalizedIdentification("CNPJ", "123.456.789-09")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("ignora o tipo declarado — vale só o número (tipo vem do tamanho)", () => {
    // Número válido basta, mesmo sem tipo declarado.
    expect(normalizedIdentification(undefined, "12345678909")).toEqual({
      type: "CPF",
      number: "12345678909",
    });
  });

  it("retorna null quando falta o número", () => {
    expect(normalizedIdentification("CPF", undefined)).toBeNull();
    expect(normalizedIdentification(undefined, undefined)).toBeNull();
  });
});

describe("parsePhone", () => {
  it("extrai DDD+número de um celular mascarado", () => {
    expect(parsePhone("(54) 99999-9999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
  });

  it("extrai DDD+número de um fixo mascarado", () => {
    expect(parsePhone("(54) 3222-1111")).toEqual({
      area_code: "54",
      number: "32221111",
    });
  });

  it("aceita já sem máscara e com +55", () => {
    expect(parsePhone("5554999999999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
    expect(parsePhone("54999999999")).toEqual({
      area_code: "54",
      number: "999999999",
    });
  });

  it("retorna undefined pra número curto/vazio/inválido", () => {
    expect(parsePhone("123")).toBeUndefined();
    expect(parsePhone("")).toBeUndefined();
    expect(parsePhone(undefined)).toBeUndefined();
  });
});

describe("isMercadoPagoNotFound (Bug-030)", () => {
  it("reconhece o 'não existe' da Orders API nas formas do SDK", () => {
    expect(isMercadoPagoNotFound({ status: 404, message: "x" })).toBe(true);
    expect(isMercadoPagoNotFound({ statusCode: 404 })).toBe(true);
    expect(
      isMercadoPagoNotFound({ cause: [{ code: "order_not_found" }] }),
    ).toBe(true);
    expect(isMercadoPagoNotFound({ cause: { status: 404 } })).toBe(true);
  });

  it("qualquer outra falha continua sendo falha", () => {
    expect(isMercadoPagoNotFound(new Error("banco fora"))).toBe(false);
    expect(isMercadoPagoNotFound({ status: 500 })).toBe(false);
    expect(isMercadoPagoNotFound(null)).toBe(false);
    expect(isMercadoPagoNotFound("404")).toBe(false);
  });
});
