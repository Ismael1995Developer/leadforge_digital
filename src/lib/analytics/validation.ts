/**
 * Schemas Zod do módulo de Analytics (Tráfego > aba Analytics — Umami).
 */

import { z } from "zod";

/** `YYYY-MM-DD`, sempre exigido nas duas pontas — sem default implícito de
 *  período (analytics sem intervalo claro é fonte de bug de atribuição). */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida");

export const analyticsPeriodQuerySchema = z
  .object({
    clientId: z.string().trim().min(1, "Informe o cliente"),
    startDate: isoDate,
    endDate: isoDate,
  })
  .refine((v) => v.startDate <= v.endDate, {
    message: "Data inicial não pode ser depois da data final",
    path: ["endDate"],
  });

export type AnalyticsPeriodQuery = z.infer<typeof analyticsPeriodQuerySchema>;
