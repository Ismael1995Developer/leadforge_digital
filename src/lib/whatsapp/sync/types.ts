/**
 * Payload do webhook de sincronização enviado pelo gateway
 * (POST /api/whatsapp-webhooks/wa-sync). Espelha gateway/src/sync-client.ts —
 * cópia manual mantida à mão, mesmo padrão já usado entre gateway/src/types.ts
 * e src/lib/whatsapp/types.ts (não há pacote compartilhado entre os serviços).
 */
import type { WaChat, WaContact, WaMessage } from "@/lib/whatsapp/types";

export interface WaSyncBatch {
  account: string;
  contacts: WaContact[];
  chats: WaChat[];
  messages: WaMessage[];
  deletedChatJids: string[];
  /**
   * `@lid` → número do mesmo contato (o gateway aprendeu a correspondência).
   * Opcional: gateway anterior a esta mudança não manda.
   */
  jidAliases?: Array<{ from: string; to: string }>;
}
