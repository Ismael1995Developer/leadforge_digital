/** Tipos do módulo de Fluxos automáticos do WhatsApp (client-safe, sem Prisma). */

export interface WaFlowStepDTO {
  id: string;
  order: number;
  text: string;
  /** Minutos de espera depois de mandar este passo até mandar o próximo. */
  waitMinutes: number;
}

export interface WaFlowDTO {
  id: string;
  space: string;
  name: string;
  active: boolean;
  steps: WaFlowStepDTO[];
  createdAt: string;
  updatedAt: string;
}
