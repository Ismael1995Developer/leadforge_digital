/**
 * Tipos da Central de Notificações persistente (Fase 11). Notificação é
 * sempre PESSOAL (tem destinatário — `userId`), ao contrário da trilha
 * compartilhada `CommercialFlowEvent` (`Back_end/src/lib/comercial/eventos.ts`) ou do
 * log técnico `TechnicalLogEvent` (`Back_end/src/lib/observability/types.ts`).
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

/**
 * O escopo de QUALQUER leitura ou marcação de notificação — os três limites
 * juntos, para nenhum deles ser esquecido por quem chama.
 *
 * Todos vêm do CONTEXTO AUTENTICADO no servidor, nunca da requisição:
 *
 * - `tenantId`: o tenant do usuário, já provado pelo caller (ver
 *   `resolveNotificationTenantId`). Antes era uma constante do arquivo, e uma
 *   notificação de qualquer outro tenant era gravada corretamente e ficava
 *   invisível para sempre;
 * - `userId`: o destinatário. Notificação é pessoal;
 * - `allowedSpaces`: os Spaces a que o usuário tem acesso agora.
 */
export interface NotificationScope {
  tenantId: string;
  userId: string;
  allowedSpaces: string[];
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
  /** Só para relógio injetado (varredura com `now` explícito, testes); ausente = agora do banco. */
  createdAt?: Date;
}
