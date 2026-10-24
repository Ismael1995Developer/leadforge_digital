/**
 * Modelo do Gerador de Contrato — 1 modelo genérico com cláusulas jurídicas
 * padrão + objeto/escopo montado dinamicamente a partir dos itens/entregáveis
 * já congelados na Proposta aceita. Função pura, sem I/O.
 *
 * Aviso: é um ponto de partida operacional, não substitui revisão jurídica.
 */

import type { ClientPersonType, Recurrence } from "@prisma/client";
import type { ProposalDTO, ProposalItem } from "@backend/lib/propostas/types";
import { splitProposalAmounts } from "@backend/lib/propostas/status";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";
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

interface ContractParty {
  companyName: string;
  contactName: string | null;
  personType: ClientPersonType | null;
  cpfCnpj: string | null;
}

export interface BuildContractContentInput {
  client: ContractParty;
  proposal: ProposalDTO;
  company: CompanyInfoDTO;
  duration: Recurrence;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  autoRenew: boolean;
  serviceClauses: { title: string; content: string }[];
}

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

function buildObjectClause(items: ProposalItem[]): string {
  const name = buildObjectServiceNames(items);
  const descriptionText = buildObjectDescription(items);
  const description = descriptionText ? `\n\n${descriptionText}` : "";
  const deliverablesText = buildDeliverablesList(items);
  const lista = deliverablesText ? `\n\n${deliverablesText}` : "";
  return (
    `CLÁUSULA 1ª — OBJETO DO CONTRATO\n\n` +
    `O presente contrato tem como objeto a prestação, pela CONTRATADA, dos ` +
    `serviços integrantes de "${name}", contratados pela CONTRATANTE.${description}${lista}`
  );
}

function buildPaymentClause(
  duration: Recurrence,
  recurringNet: number,
  setupNet: number,
  recurring: boolean,
): string {
  const cadenceLabel = CONTRACT_DURATION_LABELS[duration].toLowerCase();
  const parts: string[] = ["CLÁUSULA 2ª — VALOR E FORMA DE PAGAMENTO\n"];
  if (recurring && recurringNet > 0) {
    parts.push(
      `Pelos serviços recorrentes, a CONTRATANTE pagará à CONTRATADA o valor de ` +
        `${brl.format(recurringNet)}, cobrado na cadência ${cadenceLabel}.`,
    );
  } else if (!recurring) {
    parts.push(
      `Pelos serviços avulsos descritos na Cláusula 1ª, a CONTRATANTE pagará à ` +
        `CONTRATADA o valor único de ${brl.format(setupNet || recurringNet)}.`,
    );
  }
  if (recurring && setupNet > 0) {
    parts.push(
      `\nAlém do valor recorrente, será cobrada uma taxa única de implantação/` +
        `setup no valor de ${brl.format(setupNet)}, devida no início da prestação ` +
        `dos serviços e não descontada das cobranças posteriores.`,
    );
  }
  parts.push(
    `\nO pagamento poderá ser realizado por Pix, cartão de crédito ou link de ` +
      `pagamento indicado pela CONTRATADA. Em caso de atraso, poderão incidir ` +
      `multa de 2% sobre o valor vencido e juros de 1% ao mês, calculados ` +
      `proporcionalmente aos dias de atraso.`,
  );
  return parts.join("\n");
}

function buildPaymentClauseV2(proposal: ProposalDTO): string {
  const plan = validateProposalBillingPlanState({
    billingPlanVersion: proposal.billingPlanVersion,
    contractTermMonths: proposal.contractTermMonths,
    recurringCadenceMonths: proposal.recurringCadenceMonths,
    setupInstallmentCount: proposal.setupInstallmentCount,
    setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
    commercialTermsSnapshot: proposal.commercialTermsSnapshot,
    items: proposal.items,
    discountPercent: proposal.discount,
  });
  if (
    !plan ||
    !proposal.recurringCadenceMonths ||
    !proposal.commercialTermsSnapshot
  ) {
    throw new Error("Condições comerciais v2 incompletas");
  }
  const recurringPerCharge =
    plan.cycles.find((cycle) => cycle.recurringCents > 0)?.recurringCents ?? 0;
  const setupCondition =
    (proposal.setupInstallmentCount ?? 1) === 1
      ? "à vista"
      : `em ${proposal.setupInstallmentCount} cobranças comerciais, com intervalo de ${proposal.setupInstallmentCadenceMonths} mês(es)`;
  return [
    "CLÁUSULA 2ª — VALOR E FORMA DE PAGAMENTO\n",
    `O valor recorrente é de ${brl.format(recurringPerCharge / 100)} por cobrança, na periodicidade ${RECURRING_CADENCE_LABELS[proposal.recurringCadenceMonths]?.toLowerCase()}.`,
    `Os serviços avulsos/setup totalizam ${brl.format(plan.setupTotalCents / 100)}, pagos ${setupCondition}.`,
    `As formas de pagamento negociadas são: ${enabledPaymentMethodLabels(proposal.commercialTermsSnapshot).join(", ")}.`,
    `O valor total previsto para a vigência inicial é ${brl.format(plan.contractTotalCents / 100)}.`,
    "\nEm caso de atraso, poderão incidir multa de 2% sobre o valor vencido e juros de 1% ao mês, calculados proporcionalmente aos dias de atraso.",
  ].join("\n");
}

function buildTermClause(
  duration: Recurrence,
  startDate: string,
  endDate: string,
  autoRenew: boolean,
): string {
  const durationLabel = CONTRACT_DURATION_LABELS[duration];
  const renewText = autoRenew
    ? `Encerrado esse prazo, o contrato será renovado automaticamente por igual ` +
      `período, salvo manifestação em contrário de qualquer das partes com 30 ` +
      `(trinta) dias corridos de antecedência.`
    : `Encerrado esse prazo, o contrato não se renova automaticamente, cabendo ` +
      `às partes formalizar eventual continuidade por meio de novo instrumento.`;
  return (
    `CLÁUSULA 3ª — VIGÊNCIA E RENOVAÇÃO\n\n` +
    `Este contrato tem vigência de ${durationLabel.toLowerCase()}, iniciando-se ` +
    `em ${dateLabel(startDate)} e encerrando-se em ${dateLabel(endDate)}. ${renewText}`
  );
}

function buildTermClauseV2(
  proposal: ProposalDTO,
  startDate: string,
  endDate: string,
  autoRenew: boolean,
): string {
  if (!proposal.contractTermMonths) {
    throw new Error("Vigência contratual v2 não informada");
  }
  const renewText = autoRenew
    ? "Encerrado esse prazo, o contrato será renovado automaticamente por igual período, salvo manifestação em contrário de qualquer das partes com 30 (trinta) dias corridos de antecedência."
    : "Encerrado esse prazo, o contrato não se renova automaticamente, cabendo às partes formalizar eventual continuidade por meio de novo instrumento.";
  return (
    "CLÁUSULA 3ª — VIGÊNCIA E RENOVAÇÃO\n\n" +
    `Este contrato tem vigência de ${contractTermLabel(proposal.contractTermMonths)}, iniciando-se em ${dateLabel(startDate)} e encerrando-se em ${dateLabel(endDate)}. ${renewText}`
  );
}

const BOILERPLATE_CLAUSES = `CLÁUSULA 4ª — OBRIGAÇÕES DA CONTRATADA

São obrigações da CONTRATADA: executar os serviços descritos neste contrato com
responsabilidade e boa-fé; manter comunicação profissional com a CONTRATANTE;
utilizar os acessos recebidos exclusivamente para execução dos serviços;
respeitar os limites do escopo contratado; preservar a confidencialidade das
informações recebidas; e informar situações que possam comprometer os prazos
ou a execução dos serviços.

CLÁUSULA 5ª — OBRIGAÇÕES DA CONTRATANTE

São obrigações da CONTRATANTE: fornecer informações verdadeiras e atualizadas;
disponibilizar materiais, acessos e aprovações necessários à execução dos
serviços; realizar os pagamentos nas datas acordadas; e garantir que possui
autorização para utilizar as imagens, marcas e materiais enviados à CONTRATADA.

CLÁUSULA 6ª — CANCELAMENTO E RESCISÃO

Após o período inicial de vigência, qualquer das partes poderá solicitar o
cancelamento mediante aviso prévio de 30 (trinta) dias corridos, por escrito
(e-mail, WhatsApp ou plataforma utilizada pelas partes). Durante o aviso
prévio, os serviços continuarão sendo prestados normalmente e a cobrança
correspondente continuará devida. Valores vencidos e serviços já executados
continuarão devidos independentemente da forma de encerramento.

CLÁUSULA 7ª — CONFIDENCIALIDADE E PROTEÇÃO DE DADOS (LGPD)

As partes comprometem-se a manter confidenciais as informações comerciais,
estratégicas, financeiras e operacionais às quais tiverem acesso em razão
deste contrato, obrigação que permanece válida após o encerramento. Os dados
pessoais tratados em razão deste contrato serão utilizados somente na medida
necessária à prestação dos serviços, nos termos da Lei nº 13.709/2018 (LGPD).

CLÁUSULA 8ª — ASSINATURA ELETRÔNICA

As partes reconhecem como válida a assinatura deste contrato por meio
eletrônico, desde que permita identificar os signatários e registrar sua
manifestação de vontade, nos termos da legislação brasileira aplicável aos
documentos eletrônicos.`;

function buildFinalClause(company: CompanyInfoDTO): string {
  const foro = company.location || "[CIDADE/UF]";
  return (
    `CLÁUSULA 9ª — DISPOSIÇÕES GERAIS E FORO\n\n` +
    `A proposta comercial aceita, o briefing e os comprovantes de aprovação ` +
    `integram este contrato. Fica eleito o foro da comarca de ${foro}, ` +
    `ressalvadas as regras legais de competência aplicáveis.\n\n` +
    `E, por estarem de acordo, as partes assinam o presente instrumento.`
  );
}

function buildHeader(client: ContractParty, company: CompanyInfoDTO): string {
  const contratada =
    `CONTRATADA\n\n` +
    `LEADFORGE DIGITAL, nome fantasia de ${company.legalName || "[RAZÃO SOCIAL/NOME COMPLETO]"}, ` +
    `inscrita no CPF/CNPJ sob o nº ${company.cpfCnpj || "[CPF/CNPJ]"}, com endereço em ` +
    `${company.fullAddress || "[ENDEREÇO COMPLETO]"}, doravante denominada CONTRATADA;`;

  const isPJ = client.personType === "PJ";
  const contratante = isPJ
    ? `CONTRATANTE\n\n` +
      `${client.companyName}, inscrita no CNPJ sob o nº ${client.cpfCnpj || "[CNPJ]"}, ` +
      `neste ato representada por ${client.contactName || "[NOME DO RESPONSÁVEL]"}, ` +
      `doravante denominada CONTRATANTE;`
    : `CONTRATANTE\n\n` +
      `${client.companyName}, inscrito(a) no CPF sob o nº ${client.cpfCnpj || "[CPF]"}, ` +
      `doravante denominado(a) CONTRATANTE;`;

  return (
    `CONTRATO DE PRESTAÇÃO DE SERVIÇOS\n\n` +
    `Pelo presente instrumento particular, de um lado:\n\n${contratada}\n\n` +
    `E, de outro lado:\n\n${contratante}\n\n` +
    `Resolvem firmar o presente Contrato de Prestação de Serviços, mediante as ` +
    `cláusulas seguintes.`
  );
}

function buildSignatureBlock(
  client: ContractParty,
  company: CompanyInfoDTO,
): string {
  return (
    `[CIDADE], [DIA] de [MÊS] de [ANO].\n\n` +
    `CONTRATADA\n\nLEADFORGE DIGITAL\n\nNome/razão social: ${company.legalName || "______________________________________"}\n\nAssinatura: _____________________________________________\n\n` +
    `CONTRATANTE\n\nNome/razão social: ${client.companyName}\n\nAssinatura: _____________________________________________`
  );
}

export function buildContractContent(input: BuildContractContentInput): string {
  const {
    client,
    proposal,
    company,
    duration,
    startDate,
    endDate,
    autoRenew,
    serviceClauses,
  } = input;
  // Valores/pagamento somam TODOS os itens (Fase 9) — mesma fonte
  // (splitProposalAmounts) que syncProposalInvoice (propostas/repository.ts)
  // usa pra gerar a fatura de fato; o objeto/escopo abaixo já descreve TODOS
  // os itens da proposta.
  const discount = proposal.discount ?? 0;
  const {
    recurringNet,
    setupNet,
    hasRecurring: recurring,
  } = splitProposalAmounts(proposal.items, discount);

  const clausesBlock = renderServiceClausesBlock(serviceClauses);

  const sections = [
    buildHeader(client, company),
    buildObjectClause(proposal.items),
    ...(clausesBlock ? [clausesBlock] : []),
    proposal.billingPlanVersion === 2
      ? buildPaymentClauseV2(proposal)
      : buildPaymentClause(duration, recurringNet, setupNet, recurring),
    proposal.billingPlanVersion === 2
      ? buildTermClauseV2(proposal, startDate, endDate, autoRenew)
      : buildTermClause(duration, startDate, endDate, autoRenew),
    BOILERPLATE_CLAUSES,
    buildFinalClause(company),
    buildSignatureBlock(client, company),
  ];
  return normalizeBlankLines(sections.join("\n\n"));
}
