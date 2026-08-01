/**
 * Dados de contato da empresa (telefone, e-mail, cidade) — linha única por
 * tenant, usada na proposta comercial. Ver src/lib/empresa/types.ts.
 */

import { prisma } from "@/lib/prisma";
import { EMPRESA } from "@/lib/site";
import type { CompanyInfoDTO } from "./types";
import type { UpdateCompanyInfoInput } from "./validation";

const TENANT_ID = "leadforge";

const DEFAULTS: CompanyInfoDTO = {
  phone: EMPRESA.telefoneExibicao,
  email: EMPRESA.email,
  location: `${EMPRESA.endereco.cidade} - ${EMPRESA.endereco.estado}`,
  legalName: "",
  cpfCnpj: "",
  fullAddress: "",
};

function toDTO(row: {
  phone: string;
  email: string;
  location: string;
  legalName: string;
  cpfCnpj: string;
  fullAddress: string;
}): CompanyInfoDTO {
  return {
    phone: row.phone,
    email: row.email,
    location: row.location,
    legalName: row.legalName,
    cpfCnpj: row.cpfCnpj,
    fullAddress: row.fullAddress,
  };
}

export async function getCompanyInfo(): Promise<CompanyInfoDTO> {
  const row = await prisma.companyInfo.findUnique({
    where: { tenantId: TENANT_ID },
  });
  if (!row) return DEFAULTS;
  return toDTO(row);
}

export async function updateCompanyInfo(
  input: UpdateCompanyInfoInput,
): Promise<CompanyInfoDTO> {
  const row = await prisma.companyInfo.upsert({
    where: { tenantId: TENANT_ID },
    create: { tenantId: TENANT_ID, ...input },
    update: input,
  });
  return toDTO(row);
}
