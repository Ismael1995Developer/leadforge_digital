/**
 * Config única por tenant do lembrete do calendário editorial (Configurações,
 * admin). Ver reminders.ts (consumidor) e Back_end/database/schema.prisma.
 */

import { z } from "zod";
import { prisma } from "@backend/lib/prisma";

const TENANT_ID = "leadforge";

export interface EditorialReminderSettingsDTO {
  enabled: boolean;
  sendHour: number;
  advanceDays: number;
}

const DEFAULTS: EditorialReminderSettingsDTO = {
  enabled: true,
  sendHour: 8,
  advanceDays: 1,
};

export const updateEditorialReminderSettingsSchema = z.object({
  enabled: z.boolean(),
  sendHour: z.number().int().min(0).max(23),
  advanceDays: z.number().int().min(1).max(14),
});

export type UpdateEditorialReminderSettingsInput = z.infer<
  typeof updateEditorialReminderSettingsSchema
>;

export async function getEditorialReminderSettings(): Promise<EditorialReminderSettingsDTO> {
  const row = await prisma.editorialReminderSettings.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!row) return DEFAULTS;
  return {
    enabled: row.enabled,
    sendHour: row.sendHour,
    advanceDays: row.advanceDays,
  };
}

export async function updateEditorialReminderSettings(
  input: UpdateEditorialReminderSettingsInput,
): Promise<EditorialReminderSettingsDTO> {
  const row = await prisma.editorialReminderSettings.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
  });
  return {
    enabled: row.enabled,
    sendHour: row.sendHour,
    advanceDays: row.advanceDays,
  };
}
