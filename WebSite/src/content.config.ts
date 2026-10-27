/**
 * Desliga auto-collections do Astro 5 sobre pastas TS em `src/content/`
 * (atendimento / litoral-norte são módulos TypeScript, não Markdown).
 */
import { defineCollection, z } from "astro:content";

// Coleção vazia só para satisfazer o content layer — sem arquivos .md.
const _noop = defineCollection({
  type: "content",
  schema: z.object({}),
});

export const collections = {};
