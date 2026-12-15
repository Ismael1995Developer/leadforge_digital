/**
 * POST /api/public/projetos-solar — entrada de projeto de MICROGERAÇÃO vinda
 * do site da Ultratech (ultratechsistemas.com.br). NÃO é chamado direto pelo
 * navegador: o backend da Ultratech (rota /api/solicitar-projeto) repassa aqui
 * servidor-a-servidor com o header `x-intake-secret`. Assim o segredo nunca
 * fica exposto no cliente e só a Ultratech pode criar projetos (sem CORS,
 * sem endpoint aberto à internet).
 *
 * Cria Client + Project no espaço `solar` + anexa documentos + dispara e-mails
 * (confirmação ao cliente e aviso à Ultratech). Ver lib/intake/solar-project.
 * Devolve também `checkoutUrl`/`checkoutExpiraEm`: o pagamento acontece no
 * checkout da LeadForge (lib/intake/ultratech-checkout.ts).
 *
 * Sem LEADFORGE_INTAKE_SECRET no ambiente, o endpoint fica DESLIGADO (503).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, handleApiError } from "@backend/lib/api";
import { rateLimit } from "@backend/lib/rate-limit";
import { sendEmail } from "@backend/lib/email/sender";
import {
  createSolarProjectIntake,
  type SolarIntakeFile,
  type SolarIntakeInput,
} from "@backend/lib/intake/solar-project";
import {
  clientConfirmationEmail,
  ultratechNotificationEmail,
} from "@backend/lib/intake/solar-emails";
import { secretMatches } from "@backend/lib/security/timing-safe";
import { buildUltratechCheckoutLink } from "@backend/lib/intake/ultratech-checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Salvar arquivos no volume + enviar 2 e-mails pode levar alguns segundos.
export const maxDuration = 60;

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB por anexo
const ULTRATECH_EMAIL =
  process.env.ULTRATECH_NOTIFY_EMAIL || "ultratechsistemas@gmail.com";

// Anexos aceitos: chave do campo → kind (bate com FieldDef.name do config GD).
const FILE_FIELDS: { field: string; kind: string; label: string }[] = [
  {
    field: "doc_conta_energia",
    kind: "conta_energia",
    label: "Conta de energia",
  },
  {
    field: "doc_foto_padrao",
    kind: "foto_padrao",
    label: "Foto do padrão de entrada",
  },
  { field: "doc_cliente", kind: "cpf_cnh", label: "CPF/CNH do cliente" },
];

const intakeSchema = z.object({
  nome: z.string().trim().min(2, "Informe o nome").max(160),
  personType: z.enum(["PF", "CNPJ"]).optional(),
  documento: z.string().trim().max(40).optional(),
  whatsapp: z.string().trim().min(8, "WhatsApp inválido").max(40),
  email: z.string().trim().email("E-mail inválido").max(160),
  cep: z.string().trim().max(20).optional(),
  endereco: z.string().trim().max(200).optional(),
  numero: z.string().trim().max(20).optional(),
  bairro: z.string().trim().max(120).optional(),
  cidade: z.string().trim().max(120).optional(),
  uf: z.string().trim().max(4).optional(),
  concessionaria: z.string().trim().max(40).optional(),
  uc: z.string().trim().max(60).optional(),
  potenciaKwp: z.string().trim().max(20).optional(),
  classe: z.string().trim().max(20).optional(),
  qtdModulos: z.string().trim().max(20).optional(),
  modeloModulo: z.string().trim().max(160).optional(),
  potenciaInversor: z.string().trim().max(20).optional(),
  modeloInversor: z.string().trim().max(160).optional(),
  precoEstimado: z.string().trim().max(30).optional(),
  cupom: z.string().trim().max(40).optional(),
  observacoes: z.string().trim().max(2000).optional(),
  // honeypot — bots preenchem; se vier, descarta silenciosamente.
  website: z.string().max(0).optional().or(z.literal("")),
});

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.LEADFORGE_INTAKE_SECRET;
    if (!secret) {
      return NextResponse.json(
        { error: "Entrada de projetos desativada (segredo não configurado)." },
        { status: 503 },
      );
    }
    if (!secretMatches(req.headers.get("x-intake-secret"), secret)) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }

    // Rate limit por IP (defesa em profundidade; a Ultratech já limita antes).
    const rl = rateLimit(`intake-solar:${getClientIp(req)}`, 20, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: "Muitas solicitações. Tente novamente em instantes." },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        },
      );
    }

    const form = await req.formData();
    const raw: Record<string, string> = {};
    for (const [k, v] of form.entries()) {
      if (typeof v === "string") raw[k] = v;
    }
    const parsed = intakeSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    // Honeypot — responde OK sem criar nada.
    if (parsed.data.website) {
      return NextResponse.json({ ok: true });
    }

    const { website, ...input } = parsed.data;
    void website;

    // Anexos (opcionais). Valida tamanho; ignora vazios.
    const files: SolarIntakeFile[] = [];
    for (const f of FILE_FIELDS) {
      const v = form.get(f.field);
      if (v instanceof File && v.size > 0) {
        if (v.size > MAX_FILE_BYTES) {
          return NextResponse.json(
            { error: `Arquivo "${f.label}" acima do limite de 15 MB.` },
            { status: 413 },
          );
        }
        files.push({ kind: f.kind, label: f.label, file: v });
      }
    }

    const result = await createSolarProjectIntake(
      input as SolarIntakeInput,
      files,
    );

    // E-mails (não falham a solicitação se o SMTP estiver fora).
    // E-mails mostram o valor calculado no servidor, não o do formulário.
    const inp: SolarIntakeInput = {
      ...(input as SolarIntakeInput),
      precoEstimado:
        result.valorDevido > 0 ? result.valorDevido.toFixed(2) : undefined,
      cupom: result.cupomAplicado,
    };
    Promise.allSettled([
      sendEmail({
        to: inp.email,
        subject: "Solicitação de projeto recebida — Ultratech Sistemas",
        html: clientConfirmationEmail(inp, result),
        senderProfile: "CONTACT",
      }),
      sendEmail({
        to: ULTRATECH_EMAIL,
        replyTo: inp.email,
        subject: `Nova solicitação de microgeração — ${inp.nome}`,
        html: ultratechNotificationEmail(inp, result),
        senderProfile: "SUPPORT",
      }),
    ]).catch(() => {});

    // Checkout hospedado na LeadForge: link absoluto, assinado e com validade
    // (null quando não há o que cobrar, ex.: "sob consulta").
    return NextResponse.json({
      ok: true,
      projectId: result.projectId,
      documentsSaved: result.documentsSaved,
      valorDevido: result.valorDevido,
      ...buildUltratechCheckoutLink({
        kind: "projeto",
        reference: result.projectId,
        valorDevido: result.valorDevido,
      }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
