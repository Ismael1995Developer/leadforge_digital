/** Tipo do atalho exposto às rotas/UI (client-safe, sem Prisma). */
export interface QuickReplyDTO {
  id: string;
  space: string;
  title: string;
  shortcut: string | null;
  text: string;
  createdAt: string;
  updatedAt: string;
}
