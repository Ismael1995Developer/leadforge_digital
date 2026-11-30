"use client";

/**
 * Checkout do Mercado Pago — componente reutilizável. O Pix tem um botão
 * próprio que pula a etapa nativa do Payment Brick ("insira o e-mail para
 * receber o código Pix") e vai direto pra tela de QR code: já temos o e-mail
 * do pagador (da fatura/cliente) na maioria dos casos, então não faz sentido
 * pedir de novo. O boleto também é nosso: o Brick consulta o CEP no Mercado
 * Pago (401) e manda a UF por extenso, que a Orders API recusa. O Brick fica
 * só com cartão. Os dois fluxos terminam no mesmo backend
 * (/api/pagamentos/criar). Chama onResult com o status normalizado.
 *
 * Props: amount (R$), description, reference?, payerEmail?, space?, onResult.
 */

import { useEffect, useRef, useState } from "react";
import { initMercadoPago, Payment } from "@mercadopago/sdk-react";
import { Loader2, ShieldCheck, Zap } from "lucide-react";
import { toUf } from "@backend/lib/pagamentos/uf";
import { BoletoForm } from "./BoletoForm";
import { mensagemParaPagador } from "./mensagem-pagador";

export interface CheckoutResult {
  ok: boolean;
  id?: string;
  status?: string;
  statusDetail?: string;
  method?: string;
  pix?: {
    qrCode?: string;
    qrCodeBase64?: string;
    ticketUrl?: string;
  } | null;
  boleto?: { ticketUrl: string } | null;
  /** Desafio 3DS pendente (cartão) — abrir com <ThreeDsChallenge url=... />. */
  threeDs?: { url: string } | null;
  error?: string;
  /** Motivo real vindo do provedor (Mercado Pago) — surfaced pra diagnóstico. */
  detail?: string;
}

interface CheckoutBrickProps {
  amount: number;
  description: string;
  reference?: string;
  chargeToken?: string;
  payerEmail?: string;
  space?: string;
  /** Pré-preenche o CPF/CNPJ do cliente (quando já cadastrado) no formulário
   *  do Brick — obrigatório pro boleto, evita o pagador ter que redigitar. */
  payerDocType?: "CPF" | "CNPJ";
  payerDocNumber?: string;
  /** Nome do pagador (do cliente da cobrança). Vai como first/last name no Pix
   *  — melhora a validação antifraude do MP e reduz recusas. */
  payerName?: string;
  /** Telefone do pagador (ex.: WhatsApp já cadastrado). Qualquer formato. */
  payerPhone?: string;
  /** Endereço já cadastrado do cliente. O boleto mostra esses campos para
   *  conferência (CEP completa o resto; UF é seletor). Pix e cartão usam o
   *  mesmo endereço como sinal antifraude, quando existe. */
  payerAddress?: {
    zipCode?: string;
    streetName?: string;
    streetNumber?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
  /**
   * Métodos que esta cobrança aceita (pix, credit_card, debit_card, boleto).
   * Ausente = todos. A restrição de verdade é do servidor; aqui só se esconde
   * o que ele recusaria (ex.: fatura com desconto Pix só quita no Pix).
   */
  allowedMethods?: string[];
  onResult?: (result: CheckoutResult) => void;
}

/** Quebra um nome completo em first/last (1ª palavra = first, resto = last). */
function splitName(full?: string): { first?: string; last?: string } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  if (parts.length === 1) return { first: parts[0] };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

const PUBLIC_KEY = process.env.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY ?? "";

// initMercadoPago só pode rodar uma vez por sessão de página.
let mpInitialized = false;

// Formato do formData que o Payment Brick entrega no onSubmit do cartão.
// `federal_unit`, se vier, é convertido para a sigla antes de ir ao backend.
interface BrickFormData {
  token?: string;
  issuer_id?: string;
  payment_method_id: string;
  transaction_amount?: number;
  installments?: number;
  payer?: {
    email?: string;
    first_name?: string;
    last_name?: string;
    identification?: { type?: string; number?: string };
    address?: {
      zip_code?: string;
      street_name?: string;
      street_number?: string | number;
      neighborhood?: string;
      city?: string;
      federal_unit?: string;
    };
  };
}

// paymentType do Brick (camelCase) → type que a API Orders do MP espera.
const PAYMENT_TYPE_MAP: Record<string, string> = {
  creditCard: "credit_card",
  debitCard: "debit_card",
  ticket: "ticket",
};

interface CreatePaymentBody {
  amount: number;
  description: string;
  reference?: string;
  chargeToken?: string;
  attemptId?: string;
  space?: string;
  token?: string;
  paymentMethodId: string;
  paymentType: string;
  installments?: number;
  issuerId?: string;
  payerEmail?: string;
  payerDocType?: string;
  payerDocNumber?: string;
  payerFirstName?: string;
  payerLastName?: string;
  payerAddress?: {
    zipCode?: string;
    streetName?: string;
    streetNumber?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  };
  deviceId?: string;
  payerPhone?: string;
}

// O script de segurança do MP (injetado abaixo) popula esse global com o
// fingerprint do dispositivo. Vai pro backend e vira o header X-Meli-Session-Id.
declare global {
  interface Window {
    MP_DEVICE_SESSION_ID?: string;
  }
}

/** Device fingerprint do MP, quando o script de segurança já rodou. */
function getDeviceId(): string | undefined {
  return typeof window !== "undefined"
    ? window.MP_DEVICE_SESSION_ID
    : undefined;
}

const MP_SECURITY_SRC = "https://www.mercadopago.com/v2/security.js";

/** Injeta o script de device fingerprint do MP uma vez (idempotente). */
function loadMercadoPagoSecurity(): void {
  if (typeof document === "undefined") return;
  if (document.querySelector(`script[src="${MP_SECURITY_SRC}"]`)) return;
  const s = document.createElement("script");
  s.src = MP_SECURITY_SRC;
  s.setAttribute("view", "home");
  s.async = true;
  document.body.appendChild(s);
}

async function createPayment(body: CreatePaymentBody): Promise<CheckoutResult> {
  const res = await fetch("/api/pagamentos/criar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as CheckoutResult;
  if (!res.ok) {
    // O backend agora manda o motivo real do Mercado Pago em `detail` (ver
    // /api/pagamentos/criar). Loga o corpo inteiro no console (visível no
    // devtools, sem expor jargão técnico pro cliente) e mostra ao pagador a
    // tradução do motivo (`mensagemParaPagador`) — o código cru do MP só fica
    // no console, pra diagnosticar recusas sem depender do log do servidor.
    console.error("[pagamentos/criar] resposta de erro:", json);
    throw new Error(mensagemParaPagador(json ?? {}));
  }
  return json;
}

export function CheckoutBrick({
  amount,
  description,
  reference,
  chargeToken,
  payerEmail,
  space,
  payerDocType,
  payerDocNumber,
  payerName,
  payerPhone,
  payerAddress: payerAddressProp,
  allowedMethods,
  onResult,
}: CheckoutBrickProps) {
  const allows = (m: string) => !allowedMethods || allowedMethods.includes(m);
  const showPix = allows("pix");
  const showCard = allows("credit_card");
  const showDebit = allows("debit_card");
  const showTicket = allows("boleto");
  const showBrick = showCard || showDebit;
  const [ready, setReady] = useState(false);
  const [pixEmail, setPixEmail] = useState("");
  const [pixLoading, setPixLoading] = useState(false);
  const [pixError, setPixError] = useState<string | null>(null);
  const attemptId = useRef<string | null>(null);
  const paymentAttemptId = () => {
    attemptId.current ??= globalThis.crypto.randomUUID();
    return attemptId.current;
  };
  // Mantém os props atuais acessíveis dentro do onSubmit sem recriar o Brick.
  const ctx = useRef({ amount, description, reference, chargeToken, space });
  ctx.current = { amount, description, reference, chargeToken, space };

  useEffect(() => {
    if (!mpInitialized && PUBLIC_KEY) {
      initMercadoPago(PUBLIC_KEY, { locale: "pt-BR" });
      mpInitialized = true;
    }
    // Device fingerprint do MP. NÃO é redundante com o initMercadoPago() acima
    // — o SDK V2 faz seu PRÓPRIO profiling internamente, mas só o correlaciona
    // quando o navegador chama mercadopago.com diretamente (ex.: tokenizar
    // cartão). Pix e boleto nunca fazem essa chamada (o pedido é criado
    // inteiramente no backend via Orders API) — sem o security.js (que expõe
    // window.MP_DEVICE_SESSION_ID pra mandarmos como X-Meli-Session-Id), o MP
    // não teria sinal de dispositivo nesses dois métodos. Confirmado testando:
    // sem esse script, MP_DEVICE_SESSION_ID fica null mesmo com o SDK V2 ativo.
    loadMercadoPagoSecurity();
    setReady(true);
  }, []);

  const handlePixClick = async () => {
    const email = (payerEmail || pixEmail).trim();
    if (!email) {
      setPixError("Informe seu e-mail para receber a confirmação do Pix.");
      return;
    }
    setPixLoading(true);
    setPixError(null);
    try {
      const result = await createPayment({
        amount: ctx.current.amount,
        description: ctx.current.description,
        reference: ctx.current.reference,
        chargeToken: ctx.current.chargeToken,
        attemptId: paymentAttemptId(),
        space: ctx.current.space,
        paymentMethodId: "pix",
        paymentType: "bank_transfer",
        payerEmail: email,
        payerDocType,
        payerDocNumber,
        payerFirstName: splitName(payerName).first,
        payerLastName: splitName(payerName).last,
        payerPhone,
        payerAddress: payerAddressProp
          ? { ...payerAddressProp, state: toUf(payerAddressProp.state) }
          : undefined,
        deviceId: getDeviceId(),
      });
      onResult?.(result);
    } catch (err) {
      setPixError(err instanceof Error ? err.message : "Erro ao gerar o Pix.");
    } finally {
      setPixLoading(false);
    }
  };

  const handleSubmit = async ({
    paymentType,
    formData,
  }: {
    paymentType: string;
    formData: BrickFormData;
  }) => {
    try {
      const addr = formData.payer?.address;
      const result = await createPayment({
        amount: ctx.current.amount,
        description: ctx.current.description,
        reference: ctx.current.reference,
        chargeToken: ctx.current.chargeToken,
        attemptId: paymentAttemptId(),
        space: ctx.current.space,
        token: formData.token,
        paymentMethodId: formData.payment_method_id,
        paymentType: PAYMENT_TYPE_MAP[paymentType] ?? paymentType,
        installments: formData.installments,
        issuerId: formData.issuer_id ? String(formData.issuer_id) : undefined,
        payerEmail: formData.payer?.email || payerEmail,
        payerDocType: formData.payer?.identification?.type,
        payerDocNumber: formData.payer?.identification?.number,
        // Cartão: o Brick não coleta nome (só o boleto tem esse campo no
        // form) — cai pro `payerName` (do cliente da cobrança) quando falta.
        payerFirstName:
          formData.payer?.first_name || splitName(payerName).first,
        payerLastName: formData.payer?.last_name || splitName(payerName).last,
        // Cartão não pergunta endereço. Se o Brick mandar um, a UF vira
        // sigla; senão usa o endereço já cadastrado do cliente.
        payerAddress: addr
          ? {
              zipCode: addr.zip_code,
              streetName: addr.street_name,
              streetNumber:
                addr.street_number != null
                  ? String(addr.street_number)
                  : undefined,
              neighborhood: addr.neighborhood,
              city: addr.city,
              state: toUf(addr.federal_unit),
            }
          : payerAddressProp
            ? { ...payerAddressProp, state: toUf(payerAddressProp.state) }
            : undefined,
        payerPhone,
        deviceId: getDeviceId(),
      });
      onResult?.(result);
    } catch (err) {
      onResult?.({
        ok: false,
        error: err instanceof Error ? err.message : "Erro no pagamento.",
      });
      // Rejeita pra o Brick sair do estado de "processando".
      throw err;
    }
  };

  return (
    <div className="space-y-4">
      {showPix && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
              <Zap className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-navy-950">Pix</p>
              <p className="text-xs text-slate-600">
                Aprovação em instantes — gera o QR code na hora
              </p>
            </div>
          </div>

          {!payerEmail && (
            <input
              type="email"
              value={pixEmail}
              onChange={(e) => setPixEmail(e.target.value)}
              placeholder="seu@email.com"
              className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none"
            />
          )}
          {pixError && <p className="mt-2 text-xs text-red-600">{pixError}</p>}

          <button
            type="button"
            onClick={handlePixClick}
            disabled={pixLoading}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-600 disabled:opacity-60"
          >
            {pixLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Zap className="h-4 w-4" />
            )}
            {pixLoading ? "Gerando Pix..." : "Pagar com Pix"}
          </button>
        </div>
      )}

      {showPix && showBrick && !showTicket && (
        <p className="text-center text-xs uppercase tracking-wide text-slate-400">
          ou pague com cartão
        </p>
      )}

      {showTicket && (
        <BoletoForm
          payerEmail={payerEmail}
          payerName={payerName}
          payerDocType={payerDocType}
          payerDocNumber={payerDocNumber}
          payerAddress={payerAddressProp}
          onSubmit={async (fields) => {
            const result = await createPayment({
              amount: ctx.current.amount,
              description: ctx.current.description,
              reference: ctx.current.reference,
              chargeToken: ctx.current.chargeToken,
              attemptId: paymentAttemptId(),
              space: ctx.current.space,
              paymentMethodId: "bolbradesco",
              paymentType: "ticket",
              payerEmail: fields.email,
              payerDocType: fields.docType,
              payerDocNumber: fields.docNumber,
              payerFirstName: fields.firstName,
              payerLastName: fields.lastName,
              payerAddress: fields.address,
              payerPhone,
              deviceId: getDeviceId(),
            });
            onResult?.(result);
          }}
        />
      )}

      {showTicket && showBrick && (
        <p className="text-center text-xs uppercase tracking-wide text-slate-400">
          ou pague com cartão
        </p>
      )}

      {!showBrick ? null : !PUBLIC_KEY ? (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          Cartão indisponível: chave pública do Mercado Pago não configurada
          (NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY). Pix e boleto continuam
          funcionando.
        </div>
      ) : !ready ? null : (
        <Payment
          initialization={{
            amount,
            ...(payerEmail || (payerDocType && payerDocNumber)
              ? {
                  payer: {
                    ...(payerEmail ? { email: payerEmail } : {}),
                    ...(payerDocType && payerDocNumber
                      ? {
                          identification: {
                            type: payerDocType,
                            number: payerDocNumber,
                          },
                        }
                      : {}),
                  },
                }
              : {}),
          }}
          customization={{
            paymentMethods: {
              // Lista vazia = método escondido (cobrança que não o aceita).
              creditCard: showCard ? "all" : [],
              debitCard: showDebit ? "all" : [],
              // Boleto fica no BoletoForm (UF em seletor + CEP nosso). Lista
              // vazia esconde o boleto dentro do Brick.
              ticket: [],
              maxInstallments: 12,
            },
          }}
          onSubmit={handleSubmit}
          onError={(error) => {
            // O Brick chama onError para TODO erro, inclusive os não críticos
            // (validação de campo, consulta de bandeira/parcelas), que ele
            // mesmo mostra no formulário. Trocar o formulário pela tela de erro
            // nesses casos impedia pagar com cartão. Só o crítico derruba.
            // `type`/`cause` são códigos do MP, sem dado do pagador.
            console.error(
              "[CheckoutBrick] erro do Mercado Pago:",
              error?.type,
              error?.cause,
            );
            if (error?.type === "critical") {
              onResult?.({
                ok: false,
                error: "Erro ao carregar o formulário.",
              });
            }
          }}
        />
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-slate-400">
        <ShieldCheck className="h-3.5 w-3.5" />
        Pagamento processado com segurança pelo Mercado Pago
      </p>
    </div>
  );
}
