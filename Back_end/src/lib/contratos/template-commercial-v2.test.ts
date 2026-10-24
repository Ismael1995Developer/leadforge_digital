import { describe, expect, it } from "vitest";
import type { ProposalDTO } from "@backend/lib/propostas/types";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";
import { buildContractContent } from "./template";
import { renderTemplate } from "./template-render";

const company: CompanyInfoDTO = {
  phone: "(11) 99999-9999",
  email: "contato@example.com",
  location: "São Paulo/SP",
  legalName: "LeadForge Digital LTDA",
  cpfCnpj: "00.000.000/0001-00",
  fullAddress: "Rua Exemplo, 123",
};

const client = {
  companyName: "Cliente Exemplo",
  contactName: "Maria",
  personType: "PJ" as const,
  cpfCnpj: "11.111.111/0001-11",
};

function proposalV2(): ProposalDTO {
  return {
    id: "proposal-v2",
    tenantId: "leadforge",
    space: "marketing",
    title: "Contrato comercial v2",
    items: [
      {
        kind: "service",
        refId: "recurring",
        name: "Recorrente",
        price: 330,
        billingType: "RECURRING",
      },
      {
        kind: "service",
        refId: "setup",
        name: "Setup",
        price: 900,
        billingType: "ONE_TIME",
      },
    ],
    discount: null,
    total: 330,
    billingPlanVersion: 2,
    contractTermMonths: 3,
    recurringCadenceMonths: 1,
    setupInstallmentCount: 3,
    setupInstallmentCadenceMonths: 1,
    commercialTermsSnapshot: {
      version: 2,
      paymentMethods: {
        pix: { enabled: true, discountBps: 500 },
        creditCard: { enabled: true, maxInstallments: 6 },
        boleto: { enabled: false },
      },
    },
  } as ProposalDTO;
}

describe("contrato gerado a partir de Proposal v2", () => {
  it("separa vigência, cadência, setup, métodos e total do contrato", () => {
    const content = buildContractContent({
      client,
      proposal: proposalV2(),
      company,
      duration: "YEARLY",
      startDate: "2026-01-01",
      endDate: "2026-04-01",
      autoRenew: false,
      serviceClauses: [],
    });

    expect(content).toContain("vigência de 3 meses");
    expect(content).toContain("periodicidade mensal");
    expect(content).toMatch(/R\$\s330,00 por cobrança/);
    expect(content).toMatch(/R\$\s900,00, pagos em 3 cobranças comerciais/);
    expect(content).toContain("Pix (5% de desconto)");
    expect(content).toContain("Cartão de crédito (até 6x)");
    expect(content).not.toContain("Boleto");
    expect(content).toMatch(/R\$\s1\.890,00/);
    expect(content).not.toContain("vigência de anual");
  });

  it("template customizado recebe resumo v2 mesmo sem placeholder novo", () => {
    const content = renderTemplate({
      templateContent:
        "Contrato {{CONTRATANTE_NOME}}. Vigência: {{VIGENCIA}}. Total: {{VALOR_TOTAL}}.",
      client,
      proposal: proposalV2(),
      company,
      duration: "YEARLY",
      startDate: "2026-01-01",
      endDate: "2026-04-01",
      serviceClauses: [],
    });

    expect(content).toContain("Vigência: 3 meses");
    expect(content).toMatch(/Total: R\$\s1\.890,00/);
    expect(content).toContain("CONDIÇÕES COMERCIAIS DA PROPOSTA V2");
    expect(content).toContain("Periodicidade da cobrança recorrente: mensal");
  });
});
