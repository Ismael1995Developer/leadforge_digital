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
import { BadRequestError } from "@backend/lib/api";
import {
  PLANOS_ULTRATECH,
  precoPlano,
  type PlanoUltratech,
} from "./ultratech-precos";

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
  /** Valor a cobrar, calculado AQUI pelo plano/ciclo (Feature-069.2). */
  valorDevido: number;
}

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

export async function createSolarPlanSignup(
  input: SolarPlanoInput,
): Promise<SolarPlanoResult> {
  // Preço no servidor (Feature-069.2): o `valor` do navegador não é autoridade.
  if (!(PLANOS_ULTRATECH as readonly string[]).includes(input.plano)) {
    throw new BadRequestError("Plano inválido.");
  }
  const valorDevido = precoPlano(input.plano as PlanoUltratech, input.ciclo);
  const valorSite = num(input.valor);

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
    valorPlano: valorDevido,
    // Auditoria: o valor que o navegador mandou, só quando divergiu.
    valorInformadoSite:
      valorSite !== undefined && Math.abs(valorSite - valorDevido) > 0.01
        ? valorSite
        : undefined,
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

  // Cliente que já existia: o plano/valor desta assinatura passa a ser o
  // vigente (é contra ele que o pagamento é conferido). Só essas chaves mudam;
  // o resto do `data` do cliente é preservado.
  if (existing) {
    const atual = await prisma.client.findUnique({
      where: { id: existing.id },
      select: { data: true },
    });
    const dataAtual = (atual?.data ?? {}) as Record<string, unknown>;
    const { valorInformadoSite: _ignorado, ...dataAnterior } = dataAtual;
    void _ignorado;
    await prisma.client.update({
      where: { id: existing.id },
      data: {
        data: {
          ...dataAnterior,
          plano: input.plano,
          cicloPlano: input.ciclo,
          valorPlano: valorDevido,
          ...(data.valorInformadoSite !== undefined
            ? { valorInformadoSite: data.valorInformadoSite }
            : {}),
        } as Prisma.InputJsonValue,
      },
    });
  }

  return { clientId, valorDevido };
}
