/**
 * Catálogo de etiquetas de Task — nome + cor, por tenant+space. `Task.tags`
 * continua `String[]` (nomes denormalizados, ver nota no schema.prisma); este
 * módulo só resolve nome→cor pro seletor/chip, nunca é a fonte dos nomes
 * gravados na Task.
 */
export interface TaskTagDTO {
  id: string;
  name: string;
  /** Sempre um hex de `TASK_TAG_COLORS` — nunca null na saída da API, mesmo
   *  a coluna sendo nullable no banco (create já atribui uma cor default). */
  color: string;
}
