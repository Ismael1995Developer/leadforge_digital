import { z } from "zod";
import { TASK_TAG_COLORS } from "./constants";

/** Cor só da allowlist — nunca hex/CSS arbitrário vindo do cliente. */
export const createTaskTagSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da etiqueta").max(40),
  color: z.enum(TASK_TAG_COLORS).optional(),
});

export type CreateTaskTagInput = z.infer<typeof createTaskTagSchema>;
