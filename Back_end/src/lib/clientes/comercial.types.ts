/**
 * DTOs da Ficha Comercial do Client (PR13) — projeções PRÓPRIAS, nunca o
 * model Prisma cru nem os DTOs completos de Deal/Proposal/Contract
 * (`DealDTO`/`ContractDTO`/`ProposalDTO` incluem hoje campos técnicos como
 * `signedIp`/`acceptedIp`/`signedUserAgent` que este módulo nunca pode
 * expor — ver auditoria PR13 §16). Toda a composição nova vive em
 * `./comercial.ts`; este arquivo só declara os shapes.
 */

import type {
  ClientStatus,
  DealStage,
  DealTemperature,
  ProposalStatus,
  ContractStatus,
  Recurrence,
  InvoiceStatus,
  TaskStatus,
  TaskType,
  TaskWorkContext,
  Priority,
  MeetingStatus,
} from "@prisma/client";

export const CLIENT_COMERCIAL_SECTIONS = [
  "overview",
  "deals",
  "proposals",
  "contracts",
  "invoices",
  "tasks",
  "meetings",
] as const;
export type ClientComercialSection = (typeof CLIENT_COMERCIAL_SECTIONS)[number];

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/** "Balde semântico" do §10 da auditoria: Deal.stage só decide em qual dos
 *  3 grupos o negócio atual cai — nunca decide o rótulo exibido (isso vem
 *  de `pipelineStage.name`/`color`, resolvidos à parte). */
export type ClientCurrentDealKind = "OPEN" | "WON" | "LOST";

export interface ClientDealSummaryDTO {
  id: string;
  title: string;
  stage: DealStage;
  temperature: DealTemperature | null;
  pipelineName: string | null;
  stageName: string | null;
  stageColor: string | null;
  assigneeName: string | null;
  estimatedValue: number | null;
  /** Total da Proposal canônica deste Deal (nunca soma de alternativas) —
   *  `null` quando não há Proposal canônica ainda. */
  commercialValue: number | null;
  createdAt: string;
  updatedAt: string;
  wonAt: string | null;
  lostAt: string | null;
}

export interface ClientProposalSummaryDTO {
  id: string;
  dealId: string | null;
  status: ProposalStatus;
  isCurrent: boolean;
  total: number;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientContractSummaryDTO {
  id: string;
  status: ContractStatus;
  proposalId: string | null;
  createdAt: string;
  signedAt: string | null;
  totalValue: number;
  duration: Recurrence;
}

export interface ClientInvoiceSummaryDTO {
  id: string;
  status: InvoiceStatus;
  type: "RECEIVABLE";
  amount: number;
  dueDate: string;
  paidAt: string | null;
  proposalId: string | null;
  contractId: string | null;
  /** Derivado no SERVIDOR (`status === "PENDING" && dueDate < startOfDay()`)
   *  — correção pós-#296, item 2: nunca recalcular no browser (fuso/relógio
   *  do cliente não é autoridade). */
  overdue: boolean;
}

export interface ClientTaskSummaryDTO {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  type: TaskType;
  workContext: TaskWorkContext | null;
  dueDate: string | null;
}

export interface ClientMeetingSummaryDTO {
  id: string;
  title: string;
  status: MeetingStatus;
  startedAt: string;
  endedAt: string | null;
  dealId: string | null;
  dealTitle: string | null;
}

export interface ClientOverviewDTO {
  client: {
    id: string;
    status: ClientStatus;
    billingBlocked: boolean;
    billingBlockedAt: string | null;
  };
  deal: {
    current: ClientDealSummaryDTO | null;
    kind: ClientCurrentDealKind | null;
  };
  proposal: {
    current: ClientProposalSummaryDTO | null;
    /** true = havia candidatas mas nenhuma pôde ser escolhida sem
     *  adivinhar (ver `deriveCanonicalProposal`) — a UI mostra "requer
     *  revisão", nunca escolhe arbitrariamente. */
    ambiguous: boolean;
  };
  contract: {
    current: ClientContractSummaryDTO | null;
  };
  financeiro: {
    emAberto: number;
    vencido: number;
    pagoAcumulado: number;
    proximaCobranca: {
      id: string;
      amount: number;
      dueDate: string;
    } | null;
  };
  operacional: {
    tasksAbertas: number;
    proximaTask: ClientTaskSummaryDTO | null;
    meeting: {
      kind: "IN_PROGRESS" | "ENDED";
      meeting: ClientMeetingSummaryDTO;
    } | null;
  };
}
