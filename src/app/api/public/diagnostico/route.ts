/**
 * POST /api/public/diagnostico — recebe site + contato do visitante, roda o
 * diagnóstico digital (sem IA) e cria um lead (Client + Deal) no espaço
 * marketing. Retorna o resultado para exibir na página. Público (sem auth):
 * honeypot + rate limit por IP.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handleApiError } from "@/lib/api";
import { getDefaultPipeline } from "@/lib/crm/pipelines/repository";
import {
  auditSite,
  normalizeSiteUrl,
  isPublicHttpUrl,
} from "@/lib/diagnostico/audit";
import type { DiagnosticResult } from "@/lib/diagnostico/types";
import { triggerAutomationsByType } from "@/lib/automacoes/repository";
import { LEAD_NOVO_AUTOMATION_TYPE } from "@/lib/automacoes/types";
import { sendMetaCapiLeadEvent } from "@/lib/tracking/metaCapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  nome: z.string().trim().min(2, "Informe seu nome").max(120),
  whatsapp: z.string().trim().min(8, "Informe um WhatsApp válido").max(40),
  email: z
    .string()
    .trim()
    .email("E-mail inválido")
    .max(160)
    .optional()
    .or(z.literal("")),
  site: z.string().trim().min(3, "Informe o endereço do site").max(200),
  // consentimento LGPD — obrigatório para criar o lead.
  consent: z.boolean().optional(),
  // honeypot — bots costumam preencher; se vier, descarta silenciosamente.
  fax: z.string().max(0).optional().or(z.literal("")),
  // Dedup do evento de conversão Meta CAPI com o Pixel do navegador (ver
  // src/lib/tracking/metaCapi.ts) — opcional, o servidor gera um id se ausente.
  eventId: z.string().trim().max(100).optional(),
  pageUrl: z.string().trim().max(500).optional(),
});

const lastByIp = new Map<string, number>();
const RATE_MS = 15_000;

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

function failingSummary(result: DiagnosticResult): string {
  const fails = result.checks
    .filter((c) => c.status !== "pass")
    .map((c) => c.label);
  return fails.length
    ? `A melhorar: ${fails.join(", ")}.`
    : "Sem pontos críticos.";
}

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req);
    if (Date.now() - (lastByIp.get(ip) ?? 0) < RATE_MS) {
      return NextResponse.json(
        { error: "Aguarde alguns segundos antes de tentar novamente." },
        { status: 429 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const data = schema.parse(body);

    // Honeypot — silencioso.
    if (data.fax) {
      lastByIp.set(ip, Date.now());
      return NextResponse.json({ ok: true });
    }

    // Consentimento LGPD obrigatório (backstop — o form já exige).
    if (!data.consent) {
      return NextResponse.json(
        { error: "É necessário autorizar o uso dos dados para contato." },
        { status: 400 },
      );
    }

    const url = normalizeSiteUrl(data.site);
    if (!url || !isPublicHttpUrl(url)) {
      return NextResponse.json(
        {
          error: "Informe um endereço de site válido (ex.: suaempresa.com.br).",
        },
        { status: 400 },
      );
    }

    lastByIp.set(ip, Date.now());

    let result: DiagnosticResult;
    try {
      result = await auditSite(url);
    } catch {
      result = {
        url: url.href,
        reachable: false,
        score: 0,
        responseMs: null,
        checks: [
          {
            id: "online",
            label: "Site no ar",
            status: "fail",
            detail: "Não conseguimos acessar este endereço.",
          },
        ],
        summary:
          "Não encontramos seu site no ar — isso costuma ser uma grande oportunidade.",
      };
    }

    // Dedup do evento de conversão Meta CAPI com o Pixel do navegador —
    // gerado aqui (fora do try abaixo) para ir na resposta mesmo se o
    // registro do lead falhar.
    const finalEventId = data.eventId || randomUUID();

    // Cria o lead no CRM (espaço marketing), sem bloquear o retorno do diagnóstico.
    try {
      const client = await prisma.client.create({
        data: {
          tenantId: "leadforge",
          space: "marketing",
          companyName: data.nome,
          contactName: data.nome,
          whatsapp: data.whatsapp,
          email: data.email || null,
          website: result.url,
          status: "LEAD",
          notes: `Diagnóstico do site ${result.url}: nota ${result.score}/100${
            result.reachable ? "" : " (site fora do ar)"
          }. ${failingSummary(result)} Consentimento LGPD: autorizou o contato em ${new Date().toLocaleString(
            "pt-BR",
          )}.`,
        },
      });
      const pipeline = await getDefaultPipeline("leadforge", "marketing");
      const initialStage =
        pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];
      await prisma.deal.create({
        data: {
          tenantId: "leadforge",
          space: "marketing",
          title: `Diagnóstico digital — ${data.nome}`,
          clientId: client.id,
          stage: "NEW_LEAD",
          pipelineId: pipeline.id,
          stageId: initialStage?.id,
          source: "Diagnóstico digital",
          interest: `Nota ${result.score}/100 — ${result.url}`,
          nextAction: `Apresentar diagnóstico e proposta. WhatsApp: ${data.whatsapp}`,
        },
      });

      // Notifica quem cadastrou uma automação de categoria "lead" (N8N →
      // Telegram/WhatsApp etc.). Nunca falha o diagnóstico por causa disso.
      await triggerAutomationsByType("marketing", LEAD_NOVO_AUTOMATION_TYPE, {
        clientId: client.id,
        clientName: client.companyName,
        whatsapp: client.whatsapp,
        email: client.email,
        origem: "Diagnóstico digital",
      });

      // Evento de conversão para a Meta CAPI — event_source_url é a página do
      // formulário, não o site sendo auditado (esse é um dado do lead, não da
      // conversão). Nunca falha (ver src/lib/tracking/metaCapi.ts).
      await sendMetaCapiLeadEvent(req, {
        eventId: finalEventId,
        eventSourceUrl:
          data.pageUrl ||
          req.headers.get("referer") ||
          "https://leadforgedigital.com.br/diagnostico",
        fallbackPath: "/diagnostico",
        email: data.email,
        phone: data.whatsapp,
        fullName: data.nome,
        customData: { content_name: "diagnostico" },
      });
    } catch (error) {
      // Não falha o diagnóstico se o registro do lead der erro.
      console.error(
        "[Diagnóstico] Resultado gerado, mas lead não persistido.",
        {
          reason: error instanceof Error ? error.name : "unknown",
        },
      );
    }

    return NextResponse.json({ result, eventId: finalEventId });
  } catch (error) {
    return handleApiError(error);
  }
}
