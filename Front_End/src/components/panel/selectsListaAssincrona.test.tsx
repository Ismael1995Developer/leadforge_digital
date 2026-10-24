// @vitest-environment jsdom
/**
 * Cliente vinculado continua selecionado ao reabrir contato, ferramenta,
 * lançamento financeiro e acesso. Nos quatro a lista de clientes chega por
 * fetch depois de o formulário montar; num <select> não-controlado o valor
 * salvo era aplicado antes de a <option> existir e o campo reabria vazio.
 * (Tarefa, negócio e proposta têm suíte própria ao lado do formulário.)
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ContactForm } from "./crm/ContactForm";
import { ToolForm } from "./ferramentas/ToolForm";
import { InvoiceForm } from "./financeiro/InvoiceForm";
import { AccessForm } from "./acessos/AccessForm";
import type { CrmContactDTO } from "@backend/lib/crm/contacts/types";
import type { ToolDTO } from "@backend/lib/ferramentas/types";
import type { InvoiceDTO } from "@backend/lib/financeiro/types";
import type { AccessDTO } from "@backend/lib/acessos/types";

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).startsWith("/api/painel/clientes")
          ? {
              clients: [
                { id: "c-1", companyName: "Açougue Central" },
                { id: "c-2", companyName: "Padaria Bom Pão" },
              ],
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

async function clientSelect(id: string): Promise<HTMLSelectElement> {
  await screen.findByRole("option", { name: "Padaria Bom Pão" });
  return document.getElementById(id) as HTMLSelectElement;
}

const noop = vi.fn();

describe("selects de cliente com lista assíncrona", () => {
  it("ContactForm: contato reabre com a empresa selecionada", async () => {
    stubFetch();
    const contact = {
      id: "ct-1",
      name: "Diego",
      clientId: "c-2",
      consentGiven: false,
      consentAt: null,
    } as unknown as CrmContactDTO;
    render(<ContactForm initial={contact} onSuccess={noop} onCancel={noop} />);

    expect((await clientSelect("contact-clientId")).value).toBe("c-2");
  });

  it("ContactForm: criação a partir de uma empresa já abre com ela", async () => {
    stubFetch();
    render(
      <ContactForm defaultClientId="c-1" onSuccess={noop} onCancel={noop} />,
    );

    expect((await clientSelect("contact-clientId")).value).toBe("c-1");
  });

  it("ToolForm: ferramenta repassada reabre com o cliente selecionado", async () => {
    stubFetch();
    const tool = {
      id: "t-1",
      name: "Hospedagem",
      category: null,
      cost: 50,
      cycle: "MONTHLY",
      dueDay: null,
      clientId: "c-2",
      creditCardId: null,
      active: true,
      notes: null,
    } as unknown as ToolDTO;
    render(<ToolForm initial={tool} onSuccess={noop} onCancel={noop} />);

    expect((await clientSelect("clientId")).value).toBe("c-2");
  });

  it("InvoiceForm: lançamento reabre com o cliente selecionado", async () => {
    stubFetch();
    const invoice = {
      id: "i-1",
      type: "RECEIVABLE",
      description: "Mensalidade",
      amount: 100,
      dueDate: "2026-10-20T00:00:00.000Z",
      clientId: "c-2",
      status: "PENDING",
      recurring: false,
      category: null,
      lineType: null,
      notes: null,
      paidAt: null,
      paidAmount: null,
      paymentMethod: null,
      billingRunId: null,
    } as unknown as InvoiceDTO;
    render(<InvoiceForm initial={invoice} onSuccess={noop} onCancel={noop} />);

    expect((await clientSelect("clientId")).value).toBe("c-2");
  });

  it("AccessForm: acesso reabre com o cliente selecionado", async () => {
    stubFetch();
    const access = {
      id: "a-1",
      platform: "Google Ads",
      identifier: null,
      status: "ACTIVE",
      holder: null,
      url: null,
      clientId: "c-2",
      notes: null,
    } as unknown as AccessDTO;
    render(<AccessForm initial={access} onSuccess={noop} onCancel={noop} />);

    expect((await clientSelect("clientId")).value).toBe("c-2");
  });
});
