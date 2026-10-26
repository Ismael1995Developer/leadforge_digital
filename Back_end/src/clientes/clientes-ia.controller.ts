/**
 * NestJS do domínio clientes — geração por IA (fase 8).
 *
 * Isolado de propósito: é o ÚNICO controller do domínio que importa os
 * módulos de IA (`calendario-editorial/ai`, `planejamento-editorial/ai`).
 * O fluxo manual (`gerar-manual`) fica em `clientes-planejamento.controller`
 * e nunca importa IA — mesma separação das rotas Next (ver
 * `planejamento-editorial/no-ai-guard.test.ts`).
 *
 * Sem `ANTHROPIC_API_KEY` (ou com a IA desligada pela política do tenant)
 * responde 503 e a UI cai pro modo manual. Nunca grava: devolve rascunho.
 */

import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { NotFoundError, ServiceUnavailableError } from "@backend/lib/api";
import { getTenantAiPolicy } from "@backend/lib/ai/policy";
import {
  aiConfigured as postTextAiConfigured,
  generatePostText,
} from "@backend/lib/calendario-editorial/ai";
import { getClient } from "@backend/lib/clientes/repository";
import {
  aiConfigured as planAiConfigured,
  generateEditorialPlanDraft,
} from "@backend/lib/planejamento-editorial/ai";
import { wizardAnswersSchema } from "@backend/lib/planejamento-editorial/validation";
import { usuarioAutenticado } from "./clientes.http";

const gerarTextoSchema = z.object({
  network: z.string().min(1, "Selecione a rede social."),
  postType: z.string().max(120).optional(),
  funnel: z.string().max(20).optional(),
  briefing: z
    .string()
    .trim()
    .min(3, "Descreva o que o post precisa comunicar.")
    .max(2000),
});

@Controller("api/painel/clientes")
export class ClientesIaController {
  /** Legenda de um post por IA. Body: { network, postType?, funnel?, briefing }. */
  @Post(":id/calendario/gerar-texto")
  @HttpCode(200)
  async gerarTexto(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();

    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !postTextAiConfigured()) {
      throw new ServiceUnavailableError(
        "Geração por IA indisponível: configure a ANTHROPIC_API_KEY. Escreva o texto manualmente.",
      );
    }

    const parsed = gerarTextoSchema.parse(body);

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    return generatePostText({
      companyName: client.companyName,
      segment: client.segment,
      network: parsed.network,
      postType: parsed.postType,
      funnel: parsed.funnel,
      briefing: parsed.briefing,
    });
  }

  /** Submit da Etapa 6 do wizard: rascunho do planejamento por IA. */
  @Post(":id/calendario/planejamento/gerar")
  @HttpCode(200)
  async gerarPlanejamento(@Param("id") id: string, @Body() body: unknown) {
    await usuarioAutenticado();

    const aiPolicy = await getTenantAiPolicy();
    if (!aiPolicy.enabled || !planAiConfigured()) {
      throw new ServiceUnavailableError(
        "Geração por IA indisponível: configure a ANTHROPIC_API_KEY.",
      );
    }

    const parsed = wizardAnswersSchema.parse(body);

    const client = await getClient(id);
    if (!client) throw new NotFoundError("Cliente não encontrado");

    const { periodo, estrategia, pilares, datasSazonais, preferencias } =
      parsed;
    const draft = await generateEditorialPlanDraft({
      clientName: client.companyName,
      segment: client.segment,
      city: client.city,
      state: client.state,
      quotas: periodo.quotas,
      estrategia,
      pilares,
      datasSazonais,
      preferencias,
    });

    return { draft };
  }
}
