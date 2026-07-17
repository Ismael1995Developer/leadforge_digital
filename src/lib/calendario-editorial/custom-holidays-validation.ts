import { z } from "zod";

const monthDayRegex = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const customHolidayCreateSchema = z.object({
  monthDay: z
    .string()
    .regex(monthDayRegex, "Formato inválido — use MM-DD (ex.: 03-08)"),
  nome: z.string().trim().min(1, "Nome obrigatório").max(120),
});

export const customHolidayImportSchema = z.array(customHolidayCreateSchema);

export type CustomHolidayCreateInput = z.infer<
  typeof customHolidayCreateSchema
>;
