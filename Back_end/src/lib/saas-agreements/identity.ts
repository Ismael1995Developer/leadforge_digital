/**
 * OAB e CPF dos convênios (Feature-078): normaliza, valida a forma e devolve
 * SÓ o HMAC. O valor em claro nunca é gravado, logado nem devolvido.
 *
 * Não há consulta externa: a OAB não tem API pública. O que se garante aqui é
 * forma, UF aceita e uma adesão por inscrição; quem confere a pessoa é o
 * Master, no painel.
 *
 * O segredo é o do registro de teste (`TRIAL_CLAIM_HMAC_SECRET`), com prefixo
 * próprio. Na rotação confere-se a versão atual e a anterior; adesão gravada
 * com versão mais antiga que isso deixa de ser reconhecida.
 */

import { isValidCpf } from "../shared/documento";
import {
  keyedDigests,
  type TrialClaimKeyring,
} from "../saas-signup/trial-claim";
import { AgreementError } from "./errors";
import type { AgreementRequirements } from "./rules";

export interface AgreementIdentityInput {
  nome?: string;
  oab?: string;
  uf?: string;
  cpf?: string;
}

export interface IdentityDigest {
  write: string;
  check: string[];
}

export interface AgreementIdentity {
  holderName: string | null;
  oabUf: string | null;
  oab: IdentityDigest | null;
  cpf: IdentityDigest | null;
  keyVersion: number | null;
}

/** "RS 012.345" → "12345". `null` = fora da forma de uma inscrição. */
export function normalizeOab(raw: string): string | null {
  if (!/^[\d.\s-]{1,20}$/.test(raw.trim())) return null;
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  return /^\d{1,7}$/.test(digits) ? digits : null;
}

function digest(keyring: TrialClaimKeyring, material: string): IdentityDigest {
  const d = keyedDigests(keyring, material);
  return { write: d.write.digest, check: d.check.map((c) => c.digest) };
}

export function oabDigest(
  keyring: TrialClaimKeyring,
  uf: string,
  oab: string,
): IdentityDigest | null {
  const number = normalizeOab(oab);
  return number ? digest(keyring, `agreement-oab\n${uf}\n${number}`) : null;
}

export function cpfDigest(
  keyring: TrialClaimKeyring,
  cpf: string,
): IdentityDigest | null {
  if (!isValidCpf(cpf)) return null;
  return digest(keyring, `agreement-cpf\n${cpf.replace(/\D/g, "")}`);
}

/** Confere as exigências do convênio. Lança `AgreementError` na 1ª recusa. */
export function checkIdentity(
  requirements: AgreementRequirements,
  input: AgreementIdentityInput,
  keyring: TrialClaimKeyring | null,
): AgreementIdentity {
  const out: AgreementIdentity = {
    holderName: null,
    oabUf: null,
    oab: null,
    cpf: null,
    keyVersion: null,
  };
  if (!requirements.oabUfs && !requirements.cpf) return out;

  const name = input.nome?.trim().replace(/\s+/g, " ") ?? "";
  if (name.length < 5 || name.length > 120 || !name.includes(" ")) {
    throw new AgreementError("NAME_REQUIRED");
  }
  // Falha fechada: sem segredo não há como impedir a repetição.
  if (!keyring) throw new AgreementError("UNAVAILABLE");
  out.holderName = name;
  out.keyVersion = keyring.current.version;

  if (requirements.oabUfs) {
    const uf = input.uf?.trim().toUpperCase() ?? "";
    if (!input.oab?.trim() || !uf) throw new AgreementError("OAB_REQUIRED");
    if (!requirements.oabUfs.includes(uf)) {
      throw new AgreementError("UF_NOT_ACCEPTED");
    }
    out.oab = oabDigest(keyring, uf, input.oab);
    if (!out.oab) throw new AgreementError("OAB_INVALID");
    out.oabUf = uf;
  }
  if (requirements.cpf) {
    out.cpf = cpfDigest(keyring, input.cpf ?? "");
    if (!out.cpf) throw new AgreementError("CPF_INVALID");
  }
  return out;
}
