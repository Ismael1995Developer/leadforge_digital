/**
 * POST /api/chamados — abertura PÚBLICA de chamado (sem login).
 * Honeypot + rate limit por IP + Turnstile + consentimento LGPD obrigatório.
 * Cria o ticket no espaço informado, envia confirmação ao solicitante e aviso
 * à equipe. O e-mail nunca derruba a resposta: se falhar, o chamado já foi
 * registrado.
 *
 * Sobre o rate limit: é por INSTÂNCIA, em memória (lib/rate-limit.ts), então
 * não sobrevive a restart nem se soma entre réplicas. Fica assim de propósito
 * — a aplicação não usa Redis em lugar nenhum, e introduzir um só por esta
 * rota custaria mais (infra, falha, deploy) do que resolve. Quem carrega o
 * peso anti-abuso aqui é o Turnstile, que não depende de estado nosso. Rate
 * limit distribuído continua anotado como hardening futuro, pra quando a
 * aplicação passar a rodar multi-instância de fato.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { verifyTurnstile } from "@/lib/turnstile";
import { getEmailConfig, sendEmail } from "@/lib/email";
import { publicTicketSchema } from "@/lib/tickets/validation";
import { rejectAttachmentSet } from "@/lib/tickets/attachments";
import {
  SIGNATURE_HEAD_BYTES,
  verifySignature,
} from "@/lib/tickets/file-signature";
import { createTicket, logTicketEvent } from "@/lib/tickets/repository";
import {
  getTicketForm,
  type TicketFormConfig,
} from "@/lib/tickets/form-config";
import { renderTeamEmail, teamSubject } from "@/lib/tickets/email";
import { getSpaceLogo } from "@/lib/marca/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const ip = clientIp(req);
    const limit = rateLimit(`chamado:${ip}`, 5, 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        {
          error: `Muitas aberturas seguidas. Tente novamente em ${limit.retryAfterSeconds}s.`,
        },
        { status: 429 },
      );
    }

    // O portal envia multipart quando há anexo e JSON quando não há. Aceitar
    // os dois evita um endpoint de upload anônimo separado — que seria uma
    // porta para encher o volume sem nunca criar ticket. Os arquivos sobem
    // no MESMO pedido que cria o ticket, ou não sobem.
    const contentType = req.headers.get("content-type") ?? "";
    let body: unknown = {};
    let anexos: File[] = [];

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData().catch(() => null);
      if (!form) {
        return NextResponse.json(
          { error: "Não foi possível ler o formulário." },
          { status: 400 },
        );
      }
      const dados = form.get("dados");
      body =
        typeof dados === "string"
          ? ((): unknown => {
              try {
                return JSON.parse(dados);
              } catch {
                return {};
              }
            })()
          : {};
      anexos = form
        .getAll("anexos")
        .filter((f): f is File => f instanceof File);

      const rejeicao = rejectAttachmentSet(
        anexos.map((f) => ({ name: f.name, type: f.type, size: f.size })),
      );
      if (rejeicao) {
        // A mensagem é escrita para quem está abrindo o ticket, e diz o que
        // fazer — não "MIME inválido".
        return NextResponse.json({ error: rejeicao.message }, { status: 400 });
      }

      // Segunda camada: o CONTEÚDO. Nome e MIME são declarações de quem
      // envia e mentem juntos sem dificuldade; os primeiros bytes são
      // estrutura do formato. Um `.png` que na verdade é executável morre
      // aqui, antes de qualquer gravação no volume.
      for (const f of anexos) {
        const head = new Uint8Array(
          await f.slice(0, SIGNATURE_HEAD_BYTES).arrayBuffer(),
        );
        const veredito = verifySignature(f.name, head);
        if (!veredito.ok) {
          return NextResponse.json(
            { error: veredito.message },
            { status: 400 },
          );
        }
      }
    } else {
      body = await req.json().catch(() => ({}));
    }

    const parsed = publicTicketSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dados inválidos.", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const data = parsed.data;

    // Honeypot — bots preenchem; finge sucesso sem gravar.
    if (data.website || data.fax) {
      return NextResponse.json({ ok: true });
    }

    // Anti-bot: só barra de verdade quando TURNSTILE_SECRET_KEY existe no
    // servidor — sem a chave, `verifyTurnstile` devolve true e o ambiente
    // local/de teste segue funcionando (mesmo contrato do bio-instagram).
    // Vem antes de qualquer I/O de banco: um bot não deve nos custar query.
    const humanOk = await verifyTurnstile(data.turnstileToken, ip);
    if (!humanOk) {
      return NextResponse.json(
        {
          error:
            "Verificação anti-bot falhou. Recarregue a página e tente novamente.",
        },
        { status: 400 },
      );
    }

    // Espaço precisa ter o formulário de chamado habilitado.
    const cfg = getTicketForm(data.space);
    if (!cfg || !cfg.enabled) {
      return NextResponse.json(
        { error: "Abertura de chamado indisponível para este espaço." },
        { status: 404 },
      );
    }

    // Consentimento LGPD obrigatório (o formulário já exige; backstop).
    if (!data.consent) {
      return NextResponse.json(
        {
          error: "É necessário autorizar o uso dos dados para abrir o chamado.",
        },
        { status: 400 },
      );
    }

    // Aplica logo dinâmico (salvo no banco pelo admin) nos e-mails.
    const dbLogo = await getSpaceLogo(data.space);
    const baseUrl =
      process.env.NEXT_PUBLIC_BASE_URL || "https://leadforgedigital.com.br";
    const emailCfg: TicketFormConfig = dbLogo
      ? {
          ...cfg,
          brand: {
            ...cfg.brand,
            logoUrl: `${baseUrl}/api/marca/${data.space}/logo`,
          },
        }
      : cfg;

    const { ticket, created } = await createTicket(data, {
      source: "public",
      attachments: anexos,
    });

    // NENHUM e-mail para o solicitante aqui. A tela já confirma o código, e
    // um "recebemos seu chamado" agora treinaria a pessoa a ignorar a única
    // mensagem que importa: a da triagem, que traz análise, estimativa e —
    // quando for o caso — os botões de aprovação.
    //
    // O aviso à EQUIPE continua: sem ele ninguém fica sabendo que há um
    // chamado para triar dentro do SLA, e o prazo correria no vazio.
    // Best-effort: falha de SMTP nunca desfaz o chamado já criado.
    try {
      const fallbackFrom = (() => {
        try {
          return getEmailConfig().from.address;
        } catch {
          return null;
        }
      })();
      const teamTo = cfg.notifyEmails.length
        ? cfg.notifyEmails
        : fallbackFrom
          ? [fallbackFrom]
          : [];

      if (teamTo.length) {
        await sendEmail({
          to: teamTo,
          replyTo: ticket.requesterEmail,
          subject: teamSubject(ticket, emailCfg),
          html: renderTeamEmail(
            ticket,
            emailCfg,
            `${baseUrl}/dashboard/tickets`,
          ),
        });
      }
    } catch {
      // ignora — o chamado já foi criado.
    }

    await logTicketEvent({
      space: data.space,
      ticketId: ticket.id,
      type: "ticket.created",
      message: `Chamado ${ticket.code} aberto pelo formulário público.`,
      metadata: { code: ticket.code, source: "public" },
    });

    return NextResponse.json({ ok: true, ticket: created });
  } catch (error) {
    return handleApiError(error);
  }
}
