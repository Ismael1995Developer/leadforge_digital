import { describe, expect, it } from "vitest";
import { webVitalEvent } from "./web-vitals";

describe("webVitalEvent (Feature-045.14)", () => {
  it("só LCP, INP e CLS", () => {
    expect(webVitalEvent({ name: "FCP", value: 900 }, "/")).toBeNull();
    expect(webVitalEvent({ name: "TTFB", value: 120 }, "/")).toBeNull();
    expect(webVitalEvent({ name: "LCP", value: 2512.4 }, "/")).not.toBeNull();
  });

  it("arredonda: ms para LCP/INP, CLS × 1000", () => {
    expect(
      webVitalEvent({ name: "LCP", value: 2512.4, rating: "good" }, "/", "4g")
        ?.data,
    ).toEqual({
      metrica: "LCP",
      valor: 2512,
      nota: "good",
      pagina: "/",
      rede: "4g",
    });
    expect(webVitalEvent({ name: "CLS", value: 0.0523 }, "/")?.data.valor).toBe(
      52,
    );
  });

  it("nunca leva query string nem âncora; sem rede vira 'desconhecida'", () => {
    const ev = webVitalEvent(
      { name: "INP", value: 180 },
      "/crm-whatsapp-ia?utm_source=x#planos",
    );
    expect(ev?.data.pagina).toBe("/crm-whatsapp-ia");
    expect(ev?.data.rede).toBe("desconhecida");
  });

  it("valor inválido não vira evento", () => {
    expect(webVitalEvent({ name: "LCP", value: Number.NaN }, "/")).toBeNull();
  });
});
