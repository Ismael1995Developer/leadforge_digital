import type { ProposalDTO, ProposalItem } from "@/lib/propostas/types";
import { isRecurringProposalItem } from "@/lib/propostas/types";
import type { CompanyInfoDTO } from "@/lib/empresa/types";
import type { ClientPersonType, Recurrence } from "@prisma/client";
import { CONTRACT_DURATION_LABELS } from "./types";
import {
  buildObjectServiceNames,
  buildObjectDescription,
  buildDeliverablesList,
  renderServiceClausesBlock,
  normalizeBlankLines,
} from "./composicao";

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

function splitValues(item: ProposalItem, discountPct: number, total: number) {
  const recurring = isRecurringProposalItem(item);
  if (!recurring) return { recurringNet: 0, setupNet: total };
  const factor = 1 - discountPct / 100;
  const setupNet = Math.max(
    0,
    Math.round((item.setupPrice ?? 0) * factor * 100) / 100,
  );
  return { recurringNet: total, setupNet };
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
  // Valores/pagamento continuam ancorados no primeiro item — mesma base que
  // syncProposalInvoice (propostas/repository.ts) usa pra gerar a fatura de
  // fato; OBJETO_*/ENTREGAVEIS abaixo já descrevem TODOS os itens.
  const item = proposal.items[0];
  const discount = proposal.discount ?? 0;
  const { recurringNet, setupNet } = splitValues(
    item,
    discount,
    proposal.total,
  );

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
    "{{VALOR_TOTAL}}": brl.format(proposal.total),
    "{{VIGENCIA}}": CONTRACT_DURATION_LABELS[duration].toLowerCase(),
    "{{DATA_INICIO}}": dateLabel(startDate),
    "{{DATA_FIM}}": dateLabel(endDate),
    "{{CIDADE_FORO}}": company.location || "[CIDADE/UF]",
    "{{DATA_ASSINATURA}}": dateLabel(new Date().toISOString().slice(0, 10)),
  };

  let result = templateContent;
  for (const [placeholder, value] of Object.entries(replacements)) {
    result = result.replaceAll(placeholder, value);
  }
  return normalizeBlankLines(result);
}
