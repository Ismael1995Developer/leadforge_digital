/**
 * POST /api/public/leads — recebe formulário público "Solicitar diagnóstico"
 * do site da LeadForge Digital. Encontra/cria um Client (dedupe por e-mail →
 * WhatsApp — este formulário não coleta CPF/CNPJ, só PF/CNPJ como rótulo) e
 * cria um Deal (stage=NEW_LEAD) no espaço `marketing`, que aparece na aba CRM
 * do painel.
 *
 * Endpoint público (sem auth). Honeypot + rate limit simples por IP.
 */

import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@backend/lib/prisma";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { getDefaultPipeline } from "@backend/lib/crm/pipelines/repository";
import { findOrCreatePublicClient } from "@backend/lib/clientes/repository";
import { triggerAutomationsByType } from "@backend/lib/automacoes/repository";
import { LEAD_NOVO_AUTOMATION_TYPE } from "@backend/lib/automacoes/types";
import { sendMetaCapiLeadEvent } from "@backend/lib/tracking/metaCapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PERSON_TYPES = ["PF", "CNPJ"] as const;

const leadSchema = z.object({
  nome: z.string().trim().min(2, "Informe seu nome").max(120),
  whatsapp: z.string().trim().min(8, "Informe um WhatsApp válido").max(40),
  email: z.string().trim().email("E-mail inválido").max(160),
  personType: z.enum(PERSON_TYPES, {
    error: "Selecione CNPJ ou Pessoa Física",
  }),
  description: z
    .string()
    .trim()
    .min(5, "Descreva brevemente o que precisa")
    .max(2000),
  origin: z.string().trim().max(120).optional(),
  // honeypot anti-bot — se preenchido, descarta silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
  // Dedup do evento de conversão Meta CAPI com o Pixel do navegador (ver
  // Back_end/src/lib/tracking/metaCapi.ts) — opcional, o servidor gera um id se ausente.
  eventId: z.string().trim().max(100).optional(),
  pageUrl: z.string().trim().max(500).optional(),
});

// Rate limit por IP em memória (1 envio a cada 30s).
const lastByIp = new Map<string, number>();
const RATE_MS = 30_000;

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const last = lastByIp.get(ip) ?? 0;
    if (Date.now() - last < RATE_MS) {
      return NextResponse.json(
        { error: "Aguarde alguns segundos antes de enviar novamente." },
        { status: 429 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const data = leadSchema.parse(body);

    // Honeypot — silencioso para confundir bots.
    if (data.website) {
      lastByIp.set(ip, Date.now());
      return NextResponse.json({ ok: true });
    }

    const origem = data.origin?.slice(0, 80) || "Site";

    const { client } = await findOrCreatePublicClient({
      nome: data.nome,
      whatsapp: data.whatsapp,
      email: data.email,
      personType: data.personType === "CNPJ" ? "PJ" : "PF",
      segment: data.personType === "CNPJ" ? "CNPJ" : "Pessoa Física",
      notes: data.description,
    });

    const pipeline = await getDefaultPipeline("leadforge", "marketing");
    const initialStage =
      pipeline.stages.find((s) => s.isInitial) ?? pipeline.stages[0];
    await prisma.deal.create({
      data: {
        tenantId: "leadforge",
        space: "marketing",
        title: `Solicitação de diagnóstico — ${data.nome}`,
        clientId: client.id,
        stage: "NEW_LEAD",
        pipelineId: pipeline.id,
        stageId: initialStage?.id,
        source: `Site (${origem})`,
        interest: data.description.slice(0, 200),
        nextAction: `Entrar em contato pelo WhatsApp: ${data.whatsapp}`,
      },
    });

    // Notifica quem cadastrou uma automação de categoria "lead" (N8N →
    // Telegram/WhatsApp etc.). Nunca falha o cadastro do lead por causa disso.
    await triggerAutomationsByType("marketing", LEAD_NOVO_AUTOMATION_TYPE, {
      clientId: client.id,
      clientName: client.companyName,
      whatsapp: client.whatsapp,
      email: client.email,
      origem,
    });

    // Evento de conversão para a Meta CAPI — nunca falha o cadastro do lead
    // por causa disso (ver Back_end/src/lib/tracking/metaCapi.ts).
    const finalEventId = data.eventId || randomUUID();
    await sendMetaCapiLeadEvent(req, {
      eventId: finalEventId,
      eventSourceUrl:
        data.pageUrl ||
        req.headers.get("referer") ||
        "https://leadforgedigital.com.br/",
      fallbackPath: "/",
      email: data.email,
      phone: data.whatsapp,
      fullName: data.nome,
      customData: { content_name: "lead_dialog" },
    });

    lastByIp.set(ip, Date.now());
    return NextResponse.json({ ok: true, eventId: finalEventId });
  } catch (error) {
    return handleApiError(error);
  }
}
