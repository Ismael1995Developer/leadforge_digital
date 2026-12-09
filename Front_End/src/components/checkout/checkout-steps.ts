/**
 * Conferência de cada etapa do checkout do LegisPro.
 * As frases e os limites repetem o schema do cadastro (`signupBodySchema`).
 * O servidor continua sendo quem aceita o envio.
 */

import { MIN_PASSWORD_LENGTH } from "@backend/lib/auth/password-policy";
import { isValidUf } from "@backend/lib/prospect/scrape/br-locations";
import { isValidCpfCnpj } from "@backend/lib/shared/documento";

export type CheckoutStep = 0 | 1 | 2;

export interface CheckoutStepInput {
  organizationName: string;
  email: string;
  password: string;
  fullName: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  phone: string;
  zipCode: string;
  streetName: string;
  streetNumber: string;
  neighborhood: string;
  city: string;
  state: string;
}

const digits = (value: string) => value.replace(/\D/g, "");

export function accountStepError(form: CheckoutStepInput): string | null {
  if (form.organizationName.trim().length < 2) {
    return "Informe o nome da organização.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
    return "Informe um e-mail válido.";
  }
  if (form.password.length < MIN_PASSWORD_LENGTH) {
    return "A senha precisa ter no mínimo 8 caracteres.";
  }
  return null;
}

export function holderStepError(form: CheckoutStepInput): string | null {
  const name = form.fullName.trim();
  if (name.length < 5 || name.split(/\s+/).length < 2) {
    return "Informe nome e sobrenome.";
  }
  if (!isValidCpfCnpj(form.cpfCnpj, form.personType)) {
    return form.personType === "PF" ? "CPF inválido." : "CNPJ inválido.";
  }
  if (![10, 11].includes(digits(form.phone).length)) {
    return "Informe o telefone com DDD.";
  }
  return null;
}

export function addressStepError(form: CheckoutStepInput): string | null {
  if (digits(form.zipCode).length !== 8) return "Informe um CEP válido.";
  if (form.streetName.trim().length < 2) return "Informe a rua.";
  if (form.streetNumber.trim().length < 1) return "Informe o número.";
  if (form.neighborhood.trim().length < 2) return "Informe o bairro.";
  if (form.city.trim().length < 2) return "Informe a cidade.";
  const state = form.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state) || !isValidUf(state)) {
    return "Selecione uma UF válida.";
  }
  return null;
}

/** Na última etapa, a primeira falha manda a pessoa de volta ao passo certo. */
export function checkoutStepError(
  step: CheckoutStep,
  form: CheckoutStepInput,
): { step: CheckoutStep; message: string } | null {
  if (step === 0) {
    const message = accountStepError(form);
    return message ? { step: 0, message } : null;
  }
  if (step === 1) {
    const message = holderStepError(form);
    return message ? { step: 1, message } : null;
  }
  const account = accountStepError(form);
  if (account) return { step: 0, message: account };
  const holder = holderStepError(form);
  if (holder) return { step: 1, message: holder };
  const address = addressStepError(form);
  if (address) return { step: 2, message: address };
  return null;
}
