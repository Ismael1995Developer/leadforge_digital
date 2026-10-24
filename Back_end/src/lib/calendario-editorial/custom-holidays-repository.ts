import { prisma } from "@backend/lib/prisma";
import type { CustomHoliday } from "@prisma/client";
import type { CustomHolidayCreateInput } from "./custom-holidays-validation";

const TENANT_ID = "leadforge";

export interface CustomHolidayDTO {
  id: string;
  monthDay: string;
  nome: string;
  createdAt: string;
}

function toDTO(r: CustomHoliday): CustomHolidayDTO {
  return {
    id: r.id,
    monthDay: r.monthDay,
    nome: r.nome,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function listCustomHolidays(): Promise<CustomHolidayDTO[]> {
  const rows = await prisma.customHoliday.findMany({
    where: { tenantId: TENANT_ID },
    orderBy: { monthDay: "asc" },
  });
  return rows.map(toDTO);
}

export async function createCustomHoliday(
  input: CustomHolidayCreateInput,
): Promise<CustomHolidayDTO> {
  const row = await prisma.customHoliday.create({
    data: { tenantId: TENANT_ID, monthDay: input.monthDay, nome: input.nome },
  });
  return toDTO(row);
}

export async function deleteCustomHoliday(id: string): Promise<void> {
  await prisma.customHoliday.delete({ where: { id } });
}

export async function importCustomHolidays(
  items: CustomHolidayCreateInput[],
): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;

  for (const item of items) {
    try {
      await prisma.customHoliday.create({
        data: {
          tenantId: TENANT_ID,
          monthDay: item.monthDay,
          nome: item.nome,
        },
      });
      created++;
    } catch {
      skipped++;
    }
  }
  return { created, skipped };
}

export async function getCustomHolidaysForMonth(
  month: number,
): Promise<{ monthDay: string; nome: string }[]> {
  const prefix = String(month).padStart(2, "0");
  const rows = await prisma.customHoliday.findMany({
    where: {
      tenantId: TENANT_ID,
      monthDay: { startsWith: `${prefix}-` },
    },
    select: { monthDay: true, nome: true },
    orderBy: { monthDay: "asc" },
  });
  return rows;
}
