import { z } from "zod";

import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@backend/lib/auth/password-policy";

export const signupBodySchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2, "Informe o nome da organização.")
      .max(120),
    email: z
      .string()
      .trim()
      .email("Informe um e-mail válido.")
      .max(200)
      .transform((value) => value.toLowerCase()),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE)
      .max(200),
    turnstileToken: z.string().max(4_000).optional(),
    /** Código de indicação (`?ref=`); formato validado em `saas-referral/code`. */
    ref: z.string().max(40).optional(),
  })
  .strict();

export type SignupBody = z.infer<typeof signupBodySchema>;

export const concludeBodySchema = z
  .object({
    action: z.enum(["defer", "provision"]),
  })
  .strict();
