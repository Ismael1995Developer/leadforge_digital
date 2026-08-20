/**
 * Tipos da Central de Notificações persistente (Fase 11). Notificação é
 * sempre PESSOAL (tem destinatário — `userId`), ao contrário da trilha
 * compartilhada `CommercialFlowEvent` (`src/lib/comercial/eventos.ts`) ou do
 * log técnico `TechnicalLogEvent` (`src/lib/observability/types.ts`).
 */

/** Linha de listagem — nunca inclui `userId`/`tenantId` (implícitos: sempre o usuário autenticado). */
export interface NotificationListItem {
  id: string;
  space: string;
  type: string;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  metadata: unknown;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListFilters {
  page?: number;
  pageSize?: number;
}

export interface NotificationListResult {
  notifications: NotificationListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * Entrada de criação — usada hoje só por `emitActivityMissingEvent`
 * (`lib/tarefas/activity-monitor.ts`), mas modelada para qualquer evento
 * futuro da lista do briefing (tarefa criada/atribuída, prazo, comentário
 * etc.), todos convergindo para esta mesma tabela.
 */
export interface CreateNotificationInput {
  tenantId?: string;
  space: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
  /** JÁ sanitizado pelo caller — este módulo não sanitiza (mesma divisão de
   *  responsabilidade do logger: quem monta o evento decide o que é seguro
   *  incluir, nunca PII desnecessária). */
  metadata?: Record<string, unknown> | null;
  /** Chave determinística de idempotência — garantida no banco (índice único
   *  `tenantId+dedupKey`), não só checada em código. */
  dedupKey?: string | null;
}
