/**
 * GET/POST /api/painel/configuracoes/email/teste — o envio está funcionando?
 *
 * GET diz se as variáveis estão configuradas (sem revelar quais valores).
 * POST manda uma mensagem de teste para um endereço informado e devolve se
 * saiu.
 *
 * `requireTenantAdmin`: disparar e-mail a partir do servidor é ação com
 * efeito fora do sistema, e a resposta revela se as credenciais de SMTP
 * funcionam — as duas coisas são do dono da conta, não do admin operacional.
 *
 * Nada da configuração volta na resposta: nem host, nem usuário, nem o erro
 * cru do servidor. Uma falha de autenticação do Nodemailer traz host,
 * usuário e às vezes o diálogo de autenticação inteiro, e esta tela é
 * exatamente onde alguém tiraria um print para pedir ajuda.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@backend/lib/api";
import { requireTenantAdmin } from "@backend/lib/tenant/ownership";
import { sendEmail } from "@backend/lib/email";
import { validateEmailConfig } from "@backend/lib/email/config";
import {
  TEST_EMAIL_SUBJECT,
  describeEmailFailure,
  renderTestEmail,
} from "@backend/lib/email/test-message";
import { logError, logInfo } from "@backend/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  to: z.string().trim().email("Informe um e-mail válido."),
});

export async function GET() {
  try {
    await requireTenantAdmin();
    const check = validateEmailConfig();
    return NextResponse.json({
      // `error` aqui é sempre uma frase do nosso próprio código
      // (`validateEmailConfig`), nomeando a VARIÁVEL que falta — nunca o
      // valor dela.
      configured: check.valid,
      reason: check.valid ? null : (check.error ?? null),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requireTenantAdmin();

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Dados inválidos." },
        { status: 400 },
      );
    }
    const to = parsed.data.to;

    const check = validateEmailConfig();
    if (!check.valid) {
      return NextResponse.json({
        sent: false,
        error: `Envio de e-mail não configurado: ${check.error}`,
      });
    }

    const agora = new Date();
    try {
      const resultado = await sendEmail({
        to,
        subject: TEST_EMAIL_SUBJECT,
        html: renderTestEmail(agora),
        senderProfile: "CONTACT",
      });
      if (!resultado.success) {
        throw new Error(resultado.error ?? "Falha no envio");
      }
    } catch (error) {
      // O erro completo vai para o log do servidor (onde quem investiga já
      // tem acesso); para a tela vai só a categoria acionável.
      await logError({
        scope: "configuracoes-email",
        action: "teste-envio",
        message: "Falha ao enviar e-mail de teste.",
        error,
        userId: me.user.id,
        tenantId: me.tenantId,
      });
      return NextResponse.json({
        sent: false,
        error: describeEmailFailure(error),
      });
    }

    // Sem o endereço na trilha: é dado pessoal de quem recebeu, e o registro
    // de que o teste foi feito não precisa dele.
    await logInfo({
      scope: "configuracoes-email",
      action: "teste-envio",
      message: "E-mail de teste enviado com sucesso.",
      userId: me.user.id,
      tenantId: me.tenantId,
    });

    return NextResponse.json({ sent: true, sentAt: agora.toISOString() });
  } catch (error) {
    return handleApiError(error);
  }
}
