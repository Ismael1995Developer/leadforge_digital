import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "@backend/lib/auth/password-policy";

export const inviteBodySchema = z
  .object({
    email: z.string().trim().email().max(200),
    role: z.enum(["member", "manager"]).default("member"),
  })
  .strict();

export const acceptBodySchema = z
  .object({
    token: z.string().min(20).max(200),
    name: z.string().trim().min(2).max(120),
    password: z.string().min(MIN_PASSWORD_LENGTH).max(200),
  })
  .strict();

export const previewQuerySchema = z.object({
  token: z.string().min(20).max(200),
});
