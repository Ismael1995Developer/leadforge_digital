import { z } from "zod";

export const updateCompanyInfoSchema = z.object({
  phone: z.string().trim().max(20).default(""),
  email: z.union([
    z.literal(""),
    z.string().trim().max(255).email("E-mail inválido"),
  ]),
  location: z.string().trim().max(120).default(""),
});

export type UpdateCompanyInfoInput = z.infer<typeof updateCompanyInfoSchema>;
