import type { ContractClause } from "@prisma/client";

export interface ContractClauseDTO extends Omit<
  ContractClause,
  "createdAt" | "updatedAt" | "deletedAt"
> {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  serviceIds: string[]; // serviços aos quais esta cláusula está atribuída
}
