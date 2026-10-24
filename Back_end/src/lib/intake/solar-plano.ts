/**
 * Assinatura de plano (Ultra/Power/UltraPower) vinda do site da Ultratech
 * (seção "Planos"). Cria/reaproveita um Client no espaço `solar` — diferente
 * da intake de projeto de microgeração (lib/intake/solar-project.ts), aqui
 * não existe Project: é só cadastro de cliente + o pagamento vinculado a ele
 * depois (ver Front_End/src/app/api/public/planos-ultratech/pagamento). Roda FORA de
 * sessão/cookie, mesmo padrão do solar-project.ts.
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";

const TENANT_ID = "leadforge";
const SPACE = "solar";

export interface SolarPlanoInput {
  nome: string;
  personType?: "PF" | "CNPJ";
  documento?: string;
  whatsapp: string;
  email: string;
  cep?: string;
  endereco?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  plano: string; // Ultra | Power | UltraPower
  ciclo: "mensal" | "anual";
  valor?: string | number;
}

export interface SolarPlanoResult {
  clientId: string;
}

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

export async function createSolarPlanSignup(
  input: SolarPlanoInput,
): Promise<SolarPlanoResult> {
  const existing = await prisma.client.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      deletedAt: null,
      email: input.email,
    },
    select: { id: true },
  });

  const data: Record<string, unknown> = {
    documento: input.documento || undefined,
    cep: input.cep || undefined,
    endereco: input.endereco || undefined,
    numero: input.numero || undefined,
    bairro: input.bairro || undefined,
    cidade: input.cidade || undefined,
    estado: input.uf || undefined,
    origem: "Site Ultratech (planos)",
    plano: input.plano,
    cicloPlano: input.ciclo,
    valorPlano: num(input.valor),
  };
  for (const k of Object.keys(data)) {
    if (data[k] === undefined) delete data[k];
  }

  const clientId =
    existing?.id ??
    (
      await prisma.client.create({
        data: {
          tenantId: TENANT_ID,
          space: SPACE,
          companyName: input.nome,
          contactName: input.nome,
          whatsapp: input.whatsapp,
          email: input.email,
          segment: input.personType === "CNPJ" ? "CNPJ" : "Pessoa Física",
          status: "LEAD",
          notes: `Assinatura do plano ${input.plano} (${input.ciclo}) pelo site Ultratech.`,
          data: data as Prisma.InputJsonValue,
        },
        select: { id: true },
      })
    ).id;

  return { clientId };
}
