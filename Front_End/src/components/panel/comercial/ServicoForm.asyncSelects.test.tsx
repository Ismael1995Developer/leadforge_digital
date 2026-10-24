// @vitest-environment jsdom
/**
 * Ao reabrir um serviço, "Complexidade padrão" e "SLA padrão" mostram o valor
 * salvo: as opções chegam por fetch (/precifica/opcoes) depois de o
 * formulário montar. Mesma causa dos selects de cliente.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ServicoForm } from "./ServicoForm";
import type { ServiceDTO } from "@backend/lib/comercial/types";

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url) === "/api/painel/precifica/opcoes"
          ? {
              complexityProfiles: [
                { id: "cx-1", name: "Simples" },
                { id: "cx-2", name: "Complexo" },
              ],
              slaProfiles: [
                { id: "sla-1", name: "Normal", additionalPct: 0 },
                { id: "sla-2", name: "Urgente", additionalPct: 30 },
              ],
              componentTemplates: [],
            }
          : {},
    })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SERVICE = {
  id: "svc-1",
  name: "Gestão de tráfego",
  nature: null,
  recurrence: null,
  minPrice: null,
  idealPrice: null,
  premiumPrice: null,
  priceOverrideReason: null,
  description: null,
  active: true,
  categoryId: null,
  technicalAreaId: null,
  complexityId: "cx-2",
  slaId: "sla-2",
  billingType: null,
  defaultHours: null,
  standardDeliveryDays: null,
  minimumDeliveryDays: null,
  includedRevisions: null,
  directCosts: null,
  internalDescription: null,
  commercialDescription: null,
  marketMinPrice: null,
  marketAvgPrice: null,
  marketMaxPrice: null,
} as unknown as ServiceDTO;

const select = (id: string) => document.getElementById(id) as HTMLSelectElement;

describe("ServicoForm — selects com lista assíncrona", () => {
  it("serviço reabre com complexidade e SLA salvos selecionados", async () => {
    stubFetch();
    render(
      <ServicoForm initial={SERVICE} onSuccess={vi.fn()} onCancel={vi.fn()} />,
    );

    await screen.findByRole("option", { name: "Complexo" });
    await screen.findByRole("option", { name: "Urgente" });
    expect(select("complexityId").value).toBe("cx-2");
    expect(select("slaId").value).toBe("sla-2");
  });
});
