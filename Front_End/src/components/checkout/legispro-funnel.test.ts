import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import {
  buildInitiateCheckoutParams,
  buildSubscribeParams,
  claimOnce,
  LEGISPRO_FUNNEL_PIXEL_ID,
  parseAttributionCookie,
} from "./legispro-funnel";

const plan = { plano: "plus" as const, ciclo: "monthly" as const };

describe("funil do LegisPro no navegador", () => {
  it("lê só atribuição segura do cookie", () => {
    const record = parseAttributionCookie(
      JSON.stringify({
        utm_source: "meta",
        fbclid: "IwAR0click",
        fbp: "fb.1.1710000000000.AbCdEf123",
        email: "pessoa@example.com",
      }),
    );
    expect(record.utm_source).toBe("meta");
    expect(record.fbclid).toBe("IwAR0click");
    expect(record.fbp).toBe("fb.1.1710000000000.AbCdEf123");
    expect(record).not.toHaveProperty("email");
  });

  it("InitiateCheckout não leva valor e aponta o plano", () => {
    const params = buildInitiateCheckoutParams(plan, { utm_source: "meta" });
    expect(params).toMatchObject({
      content_name: "plus",
      content_type: "product",
      content_category: "monthly",
      utm_source: "meta",
    });
    expect(params).not.toHaveProperty("value");
    expect(params).not.toHaveProperty("currency");
    expect(params.content_ids).toEqual(["erp_juridico:plus:monthly"]);
  });

  it("Subscribe só com cobrança paga em BRL, mesmo event_id do servidor, e trava na recarga", () => {
    const storage = new Map<string, string>();
    const box = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    };
    expect(
      buildSubscribeParams(
        { id: "ch_1", status: "pending", amountCents: 7900, currency: "BRL" },
        plan,
      ),
    ).toBeNull();
    expect(
      buildSubscribeParams(
        { id: "ch_2", status: "paid", amountCents: 7900 },
        plan,
      ),
    ).toBeNull();
    expect(
      buildSubscribeParams(
        { id: "ch_0", status: "paid", amountCents: 0, currency: "BRL" },
        plan,
      ),
    ).toBeNull();
    const subscription = buildSubscribeParams(
      { id: "ch_1", status: "paid", amountCents: 18900, currency: "BRL" },
      plan,
    );
    expect(subscription?.eventId).toBe("subscribe:ch_1");
    expect(subscription?.params).toEqual({
      value: 189,
      currency: "BRL",
      content_name: "plus",
      content_ids: ["erp_juridico:plus:monthly"],
      content_type: "product",
      content_category: "erp_juridico",
    });
    expect(claimOnce(box, "lf_lp_subscribe_ch_1")).toBe(true);
    expect(claimOnce(box, "lf_lp_subscribe_ch_1")).toBe(false);
    expect(LEGISPRO_FUNNEL_PIXEL_ID).not.toBe("1558366032601563");
  });

  it("não usa fbq('track') genérico nem Purchase no pagamento", () => {
    const source = readFileSync(
      new URL("./legispro-funnel.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain("trackSingle");
    expect(source).toContain("Subscribe");
    expect(source).not.toMatch(/fbq\(\s*["']track["']/);
    expect(source).not.toContain('"Purchase"');
    expect(source).not.toContain("meta-inscricao");
  });
});
