/**
 * Tipos e rótulos das ideias (Feature-021.5). Módulo PURO: a tela importa daqui
 * (a trava de arquitetura não deixa componente importar o repositório).
 */

export type IdeaStatus =
  | "PENDING"
  | "OPEN"
  | "PLANNED"
  | "IN_PROGRESS"
  | "LAUNCHED"
  | "DECLINED";

export const IDEA_STATUS_LABEL: Record<IdeaStatus, string> = {
  PENDING: "Em análise",
  OPEN: "Aberta para votos",
  PLANNED: "Planejada",
  IN_PROGRESS: "Em desenvolvimento",
  LAUNCHED: "Lançada",
  DECLINED: "Não será feita",
};

export interface FlowIdeaDTO {
  id: string;
  title: string;
  description: string;
  status: IdeaStatus;
  votes: number;
  voted: boolean;
  mine: boolean;
}

export interface AdminIdeaDTO {
  id: string;
  title: string;
  description: string;
  status: IdeaStatus;
  votes: number;
  organizationName: string;
  createdAt: string;
}
