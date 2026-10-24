/**
 * Margem por cliente e plano (PR 4D.3) — leitura (somente SELECT).
 *
 * Receita: Invoice RECEIVABLE da competência (mesma regra do Financeiro: mês
 * do `dueDate` em UTC, CANCELLED e excluídas fora, pago de fato por
 * `paidValueOf`). Custo Bolten: o relatório do 4D.2 (`getCompetenceReport`),
 * sem recálculo. Outros custos: só PAYABLE com `clientId` explícito — o vínculo
 * que o próprio Financeiro já usa para tirar a despesa do custo operacional
 * (ferramenta "repassada a um cliente"). Nada é rateado por heurística, nada
 * lê texto de descrição, e o Repasse Bolten é excluído (já está no custo
 * Bolten). Sem tabela nova e sem chamada externa.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@backend/lib/prisma";
import { paidValueOf } from "@backend/lib/financeiro/payment";
import {
  getCompetenceReport,
  type BoltenAccrualScope,
  type CompetenceStatus,
} from "./bolten-cost-accrual-repository";
import { monthOfCompetence } from "./bolten-cost-accrual";
import {
  buildMarginRows,
  groupMarginByPlan,
  planFromContractedServices,
  planFromProposalItems,
  summarizeMargin,
  type MarginPlanGroup,
  type MarginRow,
  type MarginTotals,
  type PlanRef,
} from "./bolten-margin";
import {
  BOLTEN_REPASSE_CATEGORY,
  isBoltenRepasseToolName,
} from "./bolten-repasse";

export interface MarginReport {
  competence: string;
  status: CompetenceStatus;
  availableCompetences: string[];
  rows: MarginRow[];
  totals: MarginTotals;
  byPlan: MarginPlanGroup[];
  /** Opções dos filtros (sempre do conjunto completo da competência). */
  clients: Array<{ id: string; name: string }>;
  plans: Array<{ key: string; name: string }>;
}

export interface MarginFilters {
  clientId?: string | null;
  planKey?: string | null;
}

function monthRange(competence: string): { gte: Date; lt: Date } {
  const month = monthOfCompetence(competence);
  return {
    gte: new Date(Date.UTC(month.year, month.month - 1, 1)),
    lt: new Date(Date.UTC(month.year, month.month, 1)),
  };
}

/** Plano congelado de cada fatura: proposta aceita → contrato → serviço contratado. */
async function resolveInvoicePlans(
  scope: BoltenAccrualScope,
  invoices: ReadonlyArray<{
    id: string;
    clientId: string | null;
    proposalId: string | null;
    contractId: string | null;
  }>,
): Promise<Map<string, PlanRef | null>> {
  const contractIds = [
    ...new Set(invoices.map((i) => i.contractId).filter(Boolean)),
  ] as string[];
  const contracts = contractIds.length
    ? await prisma.contract.findMany({
        where: { ...scope, id: { in: contractIds } },
        select: { id: true, proposalId: true },
      })
    : [];
  const proposalByContract = new Map(
    contracts.map((contract) => [contract.id, contract.proposalId]),
  );

  const proposalOf = (invoice: (typeof invoices)[number]): string | null =>
    invoice.proposalId ??
    (invoice.contractId
      ? (proposalByContract.get(invoice.contractId) ?? null)
      : null);

  const proposalIds = [
    ...new Set(invoices.map(proposalOf).filter(Boolean)),
  ] as string[];
  const proposals = proposalIds.length
    ? await prisma.proposal.findMany({
        where: { ...scope, id: { in: proposalIds } },
        select: { id: true, items: true, acceptedVersion: true },
      })
    : [];
  const frozenVersions = proposals.filter((p) => p.acceptedVersion !== null);
  const versions = frozenVersions.length
    ? await prisma.proposalVersion.findMany({
        where: {
          tenantId: scope.tenantId,
          OR: frozenVersions.map((p) => ({
            proposalId: p.id,
            version: p.acceptedVersion as number,
          })),
        },
        select: { proposalId: true, version: true, snapshot: true },
      })
    : [];
  const snapshotByProposal = new Map(
    versions.map((v) => [v.proposalId, v.snapshot]),
  );
  const planByProposal = new Map<string, PlanRef | null>();
  for (const proposal of proposals) {
    const snapshot = snapshotByProposal.get(proposal.id);
    const snapshotItems =
      snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
        ? (snapshot as { items?: unknown }).items
        : undefined;
    planByProposal.set(
      proposal.id,
      planFromProposalItems(snapshotItems ?? proposal.items),
    );
  }

  // Último recurso: serviço contratado (nome congelado na contratação).
  const unresolved = invoices.filter((invoice) => {
    const proposalId = proposalOf(invoice);
    return !proposalId || !planByProposal.get(proposalId);
  });
  const serviceContractIds = [
    ...new Set(unresolved.map((i) => i.contractId).filter(Boolean)),
  ] as string[];
  const serviceProposalIds = [
    ...new Set(unresolved.map((i) => i.proposalId).filter(Boolean)),
  ] as string[];
  const services =
    serviceContractIds.length || serviceProposalIds.length
      ? await prisma.contractedService.findMany({
          where: {
            ...scope,
            deletedAt: null,
            OR: [
              ...(serviceContractIds.length
                ? [{ contractId: { in: serviceContractIds } }]
                : []),
              ...(serviceProposalIds.length
                ? [{ proposalId: { in: serviceProposalIds } }]
                : []),
            ],
          },
          select: {
            contractId: true,
            proposalId: true,
            serviceId: true,
            serviceName: true,
            sitePackageId: true,
          },
        })
      : [];

  const result = new Map<string, PlanRef | null>();
  for (const invoice of invoices) {
    const proposalId = proposalOf(invoice);
    const fromProposal = proposalId ? planByProposal.get(proposalId) : null;
    if (fromProposal) {
      result.set(invoice.id, fromProposal);
      continue;
    }
    const own = services.filter(
      (service) =>
        (invoice.contractId && service.contractId === invoice.contractId) ||
        (invoice.proposalId && service.proposalId === invoice.proposalId),
    );
    result.set(invoice.id, planFromContractedServices(own));
  }
  return result;
}

export async function getBoltenMarginReport(
  scope: BoltenAccrualScope,
  competence: string | null,
  filters: MarginFilters = {},
  options: { now?: Date; timeZone?: string } = {},
): Promise<MarginReport> {
  const accrual = await getCompetenceReport(scope, competence, options);
  const range = monthRange(accrual.competence);
  const dueDate: Prisma.InvoiceWhereInput = { dueDate: range };

  const [receivables, payables, repasseTools, accrualRows] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        ...scope,
        type: "RECEIVABLE",
        deletedAt: null,
        status: { not: "CANCELLED" },
        clientId: { not: null },
        ...dueDate,
      },
      select: {
        id: true,
        clientId: true,
        amount: true,
        paidAmount: true,
        status: true,
        proposalId: true,
        contractId: true,
      },
    }),
    // Vínculo explícito ao cliente; folha e linhas confidenciais ficam fora.
    prisma.invoice.findMany({
      where: {
        ...scope,
        type: "PAYABLE",
        deletedAt: null,
        status: { not: "CANCELLED" },
        clientId: { not: null },
        userSpaceRoleId: null,
        // `confidential` é nulável: NOT (= true) descartaria os nulos em silêncio.
        OR: [{ confidential: null }, { confidential: false }],
        ...dueDate,
      },
      select: {
        id: true,
        clientId: true,
        amount: true,
        paidAmount: true,
        status: true,
        toolId: true,
        category: true,
      },
    }),
    prisma.tool.findMany({
      where: { ...scope },
      select: { id: true, name: true },
    }),
    prisma.externalAddonCostAccrual.findMany({
      where: { ...scope, competence: accrual.competence },
      select: { realPayableInvoiceId: true },
      distinct: ["realPayableInvoiceId"],
    }),
  ]);

  const repasseToolIds = new Set(
    repasseTools
      .filter((tool) => isBoltenRepasseToolName(tool.name))
      .map((tool) => tool.id),
  );
  const repasseInvoiceIds = new Set(
    accrualRows
      .map((row) => row.realPayableInvoiceId)
      .filter((id): id is string => id !== null),
  );
  const otherCosts = payables.filter(
    (invoice) =>
      !repasseInvoiceIds.has(invoice.id) &&
      !(invoice.toolId && repasseToolIds.has(invoice.toolId)) &&
      invoice.category !== BOLTEN_REPASSE_CATEGORY,
  );

  const plans = await resolveInvoicePlans(scope, receivables);

  const clientIds = new Set<string>();
  receivables.forEach((i) => i.clientId && clientIds.add(i.clientId));
  otherCosts.forEach((i) => i.clientId && clientIds.add(i.clientId));
  accrual.lines.forEach((line) => clientIds.add(line.clientId));
  const clientRows = clientIds.size
    ? await prisma.client.findMany({
        where: { ...scope, id: { in: [...clientIds] } },
        select: { id: true, companyName: true },
      })
    : [];
  const clientNames = new Map(
    clientRows.map((client) => [client.id, client.companyName]),
  );

  const allRows = buildMarginRows({
    status: accrual.status,
    clientNames,
    invoices: receivables.map((invoice) => {
      const amount = Number(invoice.amount);
      return {
        clientId: invoice.clientId as string,
        amount,
        paidValue: paidValueOf({
          status: invoice.status,
          amount,
          paidAmount:
            invoice.paidAmount === null ? null : Number(invoice.paidAmount),
        }),
        plan: plans.get(invoice.id) ?? null,
      };
    }),
    bolten: accrual.lines.map((line) => ({
      clientId: line.clientId,
      forecastAmount: line.forecastAmount,
      realAmount: line.realAmount,
    })),
    otherCosts: otherCosts.map((invoice) => {
      const amount = Number(invoice.amount);
      return {
        clientId: invoice.clientId as string,
        amount,
        paidValue: paidValueOf({
          status: invoice.status,
          amount,
          paidAmount:
            invoice.paidAmount === null ? null : Number(invoice.paidAmount),
        }),
      };
    }),
  });

  const rows = allRows.filter(
    (row) =>
      (!filters.clientId || row.clientId === filters.clientId) &&
      (!filters.planKey || row.planKey === filters.planKey),
  );
  return {
    competence: accrual.competence,
    status: accrual.status,
    availableCompetences: accrual.availableCompetences,
    rows,
    totals: summarizeMargin(rows),
    byPlan: groupMarginByPlan(rows),
    clients: allRows.map((row) => ({ id: row.clientId, name: row.clientName })),
    plans: groupMarginByPlan(allRows).map((group) => ({
      key: group.planKey,
      name: group.planName,
    })),
  };
}
