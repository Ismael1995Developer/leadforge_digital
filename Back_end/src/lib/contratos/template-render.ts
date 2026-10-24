import type { ProposalDTO } from "@backend/lib/propostas/types";
import { splitProposalAmounts } from "@backend/lib/propostas/status";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";
import type { ClientPersonType, Recurrence } from "@prisma/client";
import { CONTRACT_DURATION_LABELS } from "./types";
import {
  buildObjectServiceNames,
  buildObjectDescription,
  buildDeliverablesList,
  renderServiceClausesBlock,
  normalizeBlankLines,
} from "./composicao";
import { validateProposalBillingPlanState } from "@backend/lib/propostas/billing-plan";
import {
  contractTermLabel,
  enabledPaymentMethodLabels,
  RECURRING_CADENCE_LABELS,
} from "@backend/lib/propostas/commercial-display";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function dateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

interface RenderInput {
  templateContent: string;
  client: {
    companyName: string;
    contactName: string | null;
    personType: ClientPersonType | null;
    cpfCnpj: string | null;
    streetName?: string | null;
    streetNumber?: string | null;
    complement?: string | null;
    neighborhood?: string | null;
    city?: string | null;
    state?: string | null;
    zipCode?: string | null;
  };
  proposal: ProposalDTO;
  company: CompanyInfoDTO;
  duration: Recurrence;
  startDate: string;
  endDate: string;
  serviceClauses: { title: string; content: string }[];
}

function clientAddress(client: RenderInput["client"]): string {
  const parts = [
    client.streetName,
    client.streetNumber,
    client.complement,
    client.neighborhood,
    client.city && client.state
      ? `${client.city}/${client.state}`
      : (client.city ?? client.state),
    client.zipCode ? `CEP ${client.zipCode}` : null,
  ].filter(Boolean);
  return parts.join(", ") || "[ENDEREÇO NÃO INFORMADO]";
}

export function renderTemplate(input: RenderInput): string {
  const {
    templateContent,
    client,
    proposal,
    company,
    duration,
    startDate,
    endDate,
    serviceClauses,
  } = input;
  // Valores/pagamento somam TODOS os itens (Fase 9) — mesma fonte
  // (splitProposalAmounts) que syncProposalInvoice (propostas/repository.ts)
  // usa pra gerar a fatura de fato; OBJETO_*/ENTREGAVEIS abaixo já descrevem
  // TODOS os itens.
  const discount = proposal.discount ?? 0;
  const { recurringNet, setupNet } = splitProposalAmounts(
    proposal.items,
    discount,
  );
  const billingPlan =
    proposal.billingPlanVersion === 2
      ? validateProposalBillingPlanState({
          billingPlanVersion: proposal.billingPlanVersion,
          contractTermMonths: proposal.contractTermMonths,
          recurringCadenceMonths: proposal.recurringCadenceMonths,
          setupInstallmentCount: proposal.setupInstallmentCount,
          setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
          commercialTermsSnapshot: proposal.commercialTermsSnapshot,
          items: proposal.items,
          discountPercent: proposal.discount,
        })
      : null;
  const commercialConditions =
    billingPlan &&
    proposal.recurringCadenceMonths &&
    proposal.commercialTermsSnapshot
      ? [
          "CONDIÇÕES COMERCIAIS DA PROPOSTA V2",
          `Vigência contratual: ${contractTermLabel(billingPlan.termMonths)}.`,
          `Periodicidade da cobrança recorrente: ${RECURRING_CADENCE_LABELS[proposal.recurringCadenceMonths]?.toLowerCase() ?? `a cada ${proposal.recurringCadenceMonths} meses`}.`,
          `Valor recorrente por cobrança: ${brl.format((billingPlan.cycles.find((cycle) => cycle.recurringCents > 0)?.recurringCents ?? 0) / 100)}.`,
          `Valor total dos serviços avulsos/setup: ${brl.format(billingPlan.setupTotalCents / 100)}, distribuído em ${proposal.setupInstallmentCount} cobrança(s) comercial(is).`,
          `Condições de pagamento: ${enabledPaymentMethodLabels(proposal.commercialTermsSnapshot).join(", ")}.`,
          `Valor total previsto do contrato: ${brl.format(billingPlan.contractTotalCents / 100)}.`,
        ].join("\n")
      : "";

  const replacements: Record<string, string> = {
    "{{CONTRATANTE_NOME}}": client.companyName,
    "{{CONTRATANTE_CPF_CNPJ}}": client.cpfCnpj || "[CPF/CNPJ]",
    "{{CONTRATANTE_ENDERECO}}": clientAddress(client),
    "{{CONTRATADA_NOME}}": company.legalName || "[RAZÃO SOCIAL]",
    "{{CONTRATADA_NOME_FANTASIA}}": "LeadForge Digital",
    "{{CONTRATADA_CPF_CNPJ}}": company.cpfCnpj || "[CPF/CNPJ]",
    "{{CONTRATADA_ENDERECO}}": company.fullAddress || "[ENDEREÇO]",
    "{{CONTRATADA_EMAIL}}": company.email || "[E-MAIL]",
    "{{CONTRATADA_TELEFONE}}": company.phone || "[TELEFONE]",
    "{{OBJETO_SERVICO}}": buildObjectServiceNames(proposal.items),
    "{{OBJETO_DESCRICAO}}": buildObjectDescription(proposal.items),
    "{{ENTREGAVEIS}}": buildDeliverablesList(proposal.items),
    "{{CLAUSULAS_SERVICOS}}": renderServiceClausesBlock(serviceClauses),
    "{{VALOR_RECORRENTE}}": brl.format(recurringNet),
    "{{VALOR_IMPLANTACAO}}": brl.format(setupNet),
    "{{VALOR_TOTAL}}": brl.format(
      billingPlan ? billingPlan.contractTotalCents / 100 : proposal.total,
    ),
    "{{VIGENCIA}}": billingPlan
      ? contractTermLabel(billingPlan.termMonths)
      : CONTRACT_DURATION_LABELS[duration].toLowerCase(),
    "{{CONDICOES_COMERCIAIS}}": commercialConditions,
    "{{DATA_INICIO}}": dateLabel(startDate),
    "{{DATA_FIM}}": dateLabel(endDate),
    "{{CIDADE_FORO}}": company.location || "[CIDADE/UF]",
    "{{DATA_ASSINATURA}}": dateLabel(new Date().toISOString().slice(0, 10)),
  };

  let result = templateContent;
  const hasCommercialPlaceholder = result.includes("{{CONDICOES_COMERCIAIS}}");
  if (billingPlan) {
    // O modelo padrão antigo descrevia setup obrigatoriamente à vista e todos
    // os métodos. Quando reconhecido, substituímos somente esse trecho; em
    // modelos customizados, o resumo v2 é anexado e declarado prevalente.
    result = result.replace(
      /6\.1\.[\s\S]*?(?=6\.5\.)/,
      `6.1. {{CONDICOES_COMERCIAIS}}\n\n`,
    );
  }
  for (const [placeholder, value] of Object.entries(replacements)) {
    result = result.replaceAll(placeholder, value);
  }
  if (
    billingPlan &&
    !hasCommercialPlaceholder &&
    !result.includes(commercialConditions)
  ) {
    result +=
      "\n\nAs condições comerciais abaixo prevalecem sobre descrições genéricas de valor, periodicidade ou forma de pagamento deste modelo:\n\n" +
      commercialConditions;
  }
  return normalizeBlankLines(result);
}
