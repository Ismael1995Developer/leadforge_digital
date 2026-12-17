import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getPublicOffer = vi.hoisted(() => vi.fn());
vi.mock("@backend/lib/prisma", () => ({ prisma: {} }));
vi.mock("@backend/lib/saas-catalog/public-offer", () => ({ getPublicOffer }));

import { GET } from "./route";

const OFERTA = {
  productKey: "erp_juridico",
  versionNumber: 4,
  currency: "BRL",
  packages: [],
  addons: [],
  services: [],
  trialDays: 0,
  trialStatus: "off",
};

let ipSeq = 0;
const call = (produto: string, ip = `10.0.0.${++ipSeq}`) =>
  GET(
    new NextRequest(`https://x.test/api/public/saas/ofertas/${produto}`, {
      headers: { "x-forwarded-for": ip },
    }),
    { params: Promise.resolve({ produto }) },
  );

describe("GET /api/public/saas/ofertas/[produto] (Feature-032.1)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("devolve a oferta pública do produto, com cache curto", async () => {
    getPublicOffer.mockResolvedValue(OFERTA);

    const res = await call("erp_juridico");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(OFERTA);
    expect(res.headers.get("cache-control")).toContain("s-maxage=300");
    expect(getPublicOffer.mock.calls[0][1]).toBe("erp_juridico");
  });

  it("produto fora da lista fechada: 404 sem consultar o banco", async () => {
    for (const produto of ["agencia", "..%2Fetc", "ERP_JURIDICO", "tenants"]) {
      const res = await call(produto);
      expect(res.status).toBe(404);
    }
    expect(getPublicOffer).not.toHaveBeenCalled();
  });

  it("Flow fora de venda (075.2): 404 sem consultar o banco", async () => {
    const res = await call("leadforge_flow");
    expect(res.status).toBe(404);
    expect(getPublicOffer).not.toHaveBeenCalled();
  });

  it("sem liberação vigente (ou preço de teste): 404 indisponivel, nunca um preço", async () => {
    getPublicOffer.mockResolvedValue(null);

    const res = await call("erp_juridico");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ indisponivel: true });
  });

  it("limita por IP (429 com Retry-After) e não consulta o banco nas recusadas", async () => {
    getPublicOffer.mockResolvedValue(OFERTA);
    const status: number[] = [];
    for (let i = 0; i < 62; i++)
      status.push((await call("erp_juridico", "9.9.9.9")).status);

    expect(status.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(status[60]).toBe(429);
    expect(getPublicOffer).toHaveBeenCalledTimes(60);
    // outro IP segue liberado
    expect((await call("erp_juridico", "8.8.8.8")).status).toBe(200);
  });

  it("teste com estado desconhecido: cache de 30 s, para não prender o anúncio (074.1)", async () => {
    getPublicOffer.mockResolvedValue({ ...OFERTA, trialStatus: "unknown" });

    const res = await call("erp_juridico");

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=30");
  });
});
