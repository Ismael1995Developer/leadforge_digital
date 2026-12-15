/**
 * Entrada de projeto de MICROGERAÇÃO vinda do site da Ultratech
 * (ultratechsistemas.com.br). Cria um Client + Project no espaço `solar`
 * (fluxo GD / serviço microgeracao_fv), anexa os documentos enviados e
 * devolve o que foi criado. Roda FORA de sessão/cookie (a chamada vem de
 * outro domínio, via proxy servidor-a-servidor autenticado por segredo) —
 * por isso o espaço é fixo aqui, não `getActiveSpaceId()`.
 *
 * Espelha o padrão dos módulos do painel (lib/projetos, lib/clientes) mas
 * sem depender de auth: é a "API de um projeto para outro" descrita pelo
 * usuário (site Ultratech → sistema LeadForge, espaço Ultratech).
 */

import { prisma } from "@backend/lib/prisma";
import type { Prisma } from "@prisma/client";
import { saveUpload } from "@backend/lib/uploads/storage";
import {
  intakeFileExtension,
  isAcceptedIntakeDocument,
  readIntakeFileHead,
} from "./intake-files";
import {
  CONCESSIONARIAS,
  getServiceType,
  getFlowBoardStages,
} from "@backend/lib/projetos/config";
import {
  incrementCouponUsage,
  validateCouponForCheckout,
} from "@backend/lib/cupons/repository";
import { aplicarDesconto, precoMicrogeracao } from "./ultratech-precos";

const TENANT_ID = "leadforge";
const SPACE = "solar"; // espaço Ultratech no LeadForge OS
const SERVICE_TYPE = "microgeracao_fv";

/** Campos de texto do formulário público de microgeração. */
export interface SolarIntakeInput {
  // Cliente
  nome: string;
  personType?: "PF" | "CNPJ";
  documento?: string; // CPF ou CNPJ
  whatsapp: string;
  email: string;
  // Local
  cep?: string;
  endereco?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string; // RS | SC | SP | ... (Project.uf só recebe RS/SC/SP)
  // Concessionária / UC
  concessionaria?: string; // sigla
  uc?: string;
  // Técnico
  potenciaKwp?: string | number;
  classe?: string; // mono | bi | tri
  qtdModulos?: string | number;
  modeloModulo?: string;
  potenciaInversor?: string | number;
  modeloInversor?: string;
  // Comercial (da calculadora de preço)
  precoEstimado?: string | number;
  cupom?: string;
  observacoes?: string;
}

/** Arquivos anexados (opcionais). `kind` bate com FieldDef.name do config GD. */
export interface SolarIntakeFile {
  kind: string; // conta_energia | foto_padrao | doc_cliente
  label: string;
  file: File;
}

export interface SolarIntakeResult {
  clientId: string;
  projectId: string;
  projectTitle: string;
  concessionariaNome: string | null;
  documentsSaved: number;
  /**
   * Valor a cobrar no checkout, calculado AQUI (tabela + cupom validado no
   * banco). O `precoEstimado` do formulário não é autoridade (Feature-069.2).
   */
  valorDevido: number;
  /** Cupom aceito no cálculo (ausente se não veio ou foi recusado). */
  cupomAplicado?: string;
}

const PROJECT_UF = new Set(["RS", "SC", "SP"]);

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

/** Nome legível da concessionária a partir da sigla (ou null). */
function concessionariaNome(sigla?: string): string | null {
  if (!sigla) return null;
  return CONCESSIONARIAS.find((c) => c.sigla === sigla)?.nome ?? null;
}

export async function createSolarProjectIntake(
  input: SolarIntakeInput,
  files: SolarIntakeFile[] = [],
): Promise<SolarIntakeResult> {
  // Fluxo/etapa a partir do serviço (nunca confia em valor externo).
  const svc = getServiceType(SERVICE_TYPE);
  if (!svc)
    throw new Error("Serviço microgeracao_fv não encontrado no config.");
  const firstStage = getFlowBoardStages(svc.flow)[0].id;

  const potencia = num(input.potenciaKwp);

  // Preço no servidor (Feature-069.2): tabela pela potência + cupom validado
  // no banco contra o total sem desconto (mesma regra de /projetos-solar/cupom).
  const precoTabela = precoMicrogeracao(potencia ?? 0);
  let valorDevido = precoTabela;
  let cupomAplicado: string | undefined;
  if (input.cupom && precoTabela > 0) {
    const cupom = await validateCouponForCheckout(
      SPACE,
      input.cupom,
      precoTabela,
    );
    if (cupom.ok) {
      valorDevido = aplicarDesconto(precoTabela, cupom.discountPercentage);
      cupomAplicado = input.cupom.trim().toUpperCase();
    }
  }
  const precoSite = num(input.precoEstimado);
  const ufProject =
    input.uf && PROJECT_UF.has(input.uf.toUpperCase())
      ? input.uf.toUpperCase()
      : null;

  // 1) Cliente (espaço solar). Reusa um existente por e-mail no mesmo espaço
  //    pra não duplicar quando o cliente pede orçamento mais de uma vez.
  const existing = await prisma.client.findFirst({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      deletedAt: null,
      email: input.email,
    },
    select: { id: true },
  });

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
          notes: `Solicitação de microgeração pelo site Ultratech${
            potencia ? ` (${potencia} kWp)` : ""
          }.`,
        },
        select: { id: true },
      })
    ).id;

  // 2) Projeto (espaço solar, fluxo GD, microgeração). Campos técnicos +
  //    comerciais vão em `data` (mesma convenção do ProjetoForm do painel).
  const data: Record<string, unknown> = {
    uc: input.uc || undefined,
    classe: input.classe || undefined,
    potenciaKwp: potencia,
    qtdModulos: num(input.qtdModulos),
    modeloModulo: input.modeloModulo || undefined,
    potenciaInversor: num(input.potenciaInversor),
    modeloInversor: input.modeloInversor || undefined,
    // endereço (mesmas chaves do AddressFieldset)
    cep: input.cep || undefined,
    endereco: input.endereco || undefined,
    numero: input.numero || undefined,
    bairro: input.bairro || undefined,
    cidade: input.cidade || undefined,
    estado: ufProject || input.uf || undefined,
    // origem/comercial
    origem: "Site Ultratech (orçamento)",
    documento: input.documento || undefined,
    precoEstimado: valorDevido > 0 ? valorDevido : undefined,
    cupom: cupomAplicado,
    // Auditoria: o valor que o navegador mandou, só quando divergiu do servidor.
    precoInformadoSite:
      precoSite !== undefined && Math.abs(precoSite - valorDevido) > 0.01
        ? precoSite
        : undefined,
    observacoes: input.observacoes || undefined,
  };
  // Remove chaves undefined pra não poluir o JSON gravado.
  for (const k of Object.keys(data)) {
    if (data[k] === undefined) delete data[k];
  }

  const count = await prisma.project.count({
    where: {
      tenantId: TENANT_ID,
      space: SPACE,
      flow: svc.flow,
      stage: firstStage,
      deletedAt: null,
    },
  });

  const project = await prisma.project.create({
    data: {
      tenantId: TENANT_ID,
      space: SPACE,
      title: `Microgeração — ${input.nome}${potencia ? ` (${potencia} kWp)` : ""}`,
      flow: svc.flow,
      serviceType: SERVICE_TYPE,
      stage: firstStage,
      concessionaria: input.concessionaria || null,
      uf: ufProject,
      clientId,
      priority: "MEDIUM",
      data: data as Prisma.InputJsonValue,
      position: count,
    },
    select: { id: true, title: true },
  });

  // 2.1) Cupom aplicado → conta o uso agora que o projeto foi de fato
  //      enviado (não na validação, que só consulta). Best-effort: um cupom
  //      que sumiu entre a validação e o envio não pode derrubar a solicitação.
  if (cupomAplicado) {
    try {
      await incrementCouponUsage(SPACE, cupomAplicado);
    } catch (err) {
      console.error("[intake-solar] Falha ao contar uso do cupom:", err);
    }
  }

  // 3) Documentos anexados → volume de uploads + ProjectDocument.
  let documentsSaved = 0;
  for (const f of files) {
    if (!(f.file instanceof File) || f.file.size === 0) continue;
    try {
      // SEC-008: só PDF/imagem confirmados pelos bytes. O recusado é pulado
      // (a solicitação segue) e o log leva só o campo e a extensão.
      const head = await readIntakeFileHead(f.file);
      if (!isAcceptedIntakeDocument(f.file.name, head)) {
        console.warn(
          `[intake-solar] Anexo ${f.kind} recusado: tipo "${intakeFileExtension(f.file.name)}" não aceito.`,
        );
        continue;
      }
      const saved = await saveUpload(f.file, `projetos/${project.id}`);
      await prisma.projectDocument.create({
        data: {
          projectId: project.id,
          clientId,
          kind: f.kind,
          label: f.label,
          fileName: saved.fileName,
          filePath: saved.filePath,
          mimeType: saved.mimeType,
          size: saved.size,
          status: "received",
        },
      });
      documentsSaved++;
    } catch (err) {
      // Um anexo com problema não pode derrubar a solicitação inteira.
      console.error(`[intake-solar] Falha ao salvar anexo ${f.kind}:`, err);
    }
  }

  return {
    clientId,
    projectId: project.id,
    projectTitle: project.title,
    concessionariaNome: concessionariaNome(input.concessionaria),
    documentsSaved,
    valorDevido,
    cupomAplicado,
  };
}
