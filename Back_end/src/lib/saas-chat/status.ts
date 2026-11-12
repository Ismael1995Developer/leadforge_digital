/** Tipos do chat (Feature-021.7). Módulo PURO: as telas importam daqui. */

export interface ChatMessageDTO {
  id: string;
  direction: "CLIENT" | "STAFF";
  /** Só nas respostas da equipe; mensagem do cliente não expõe o autor. */
  authorName: string | null;
  text: string;
  createdAt: string;
}

export interface ChatPageDTO {
  messages: ChatMessageDTO[];
  unread: number;
}

export interface AdminChatThreadDTO {
  id: string;
  organizationId: string;
  organizationName: string;
  preview: string;
  lastMessageAt: string | null;
  unread: number;
}

/** Intervalo do polling, em ms. A aba escondida não consulta. */
export const CHAT_POLL_MS = 5000;
