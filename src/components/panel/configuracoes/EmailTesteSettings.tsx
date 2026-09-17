"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, Mail, XCircle } from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

interface Resultado {
  ok: boolean;
  texto: string;
}

/**
 * Teste de envio de e-mail.
 *
 * Existe porque "o cliente não recebeu" é indistinguível, de fora, de
 * "o SMTP está fora do ar": os e-mails do sistema saem em segundo plano
 * (triagem, aprovação, propostas) e a falha só aparece quando alguém
 * reclama. Aqui o envio é em primeiro plano e o resultado é imediato.
 *
 * A mensagem de erro vem PRONTA do servidor, categorizada. O erro cru do
 * SMTP traz host, usuário e às vezes o diálogo de autenticação — e esta é
 * justamente a tela onde alguém tira print para pedir ajuda.
 */
export function EmailTesteSettings() {
  const [to, setTo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [configurado, setConfigurado] = useState<boolean | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/configuracoes/email/teste")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setConfigurado(Boolean(j.configured));
        setMotivo(j.reason ?? null);
      })
      .catch(() => setConfigurado(null));
  }, []);

  const enviar = async () => {
    setEnviando(true);
    setResultado(null);
    try {
      const res = await fetch("/api/painel/configuracoes/email/teste", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setResultado({
          ok: false,
          texto: json.error || "Não foi possível enviar.",
        });
        return;
      }
      setResultado(
        json.sent
          ? {
              ok: true,
              texto: `E-mail enviado. Confira a caixa de entrada de ${to.trim()} — e o spam, se não aparecer.`,
            }
          : { ok: false, texto: json.error || "Não foi possível enviar." },
      );
    } catch {
      setResultado({
        ok: false,
        texto:
          "Não foi possível falar com o servidor. Verifique sua conexão e tente de novo.",
      });
    } finally {
      setEnviando(false);
    }
  };

  const podeEnviar = to.trim().includes("@") && !enviando;

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <p className="text-sm text-navy-100/60">
        Envia uma mensagem de teste para confirmar que o servidor de e-mail está
        funcionando. Use antes de depender dos avisos automáticos — triagem de
        chamados, aprovações e propostas saem por aqui.
      </p>

      {configurado === false && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <p className="text-xs text-amber-100">
            O envio de e-mail não está configurado neste ambiente
            {motivo ? `: ${motivo}` : "."} Configure as variáveis de ambiente do
            SMTP no servidor antes de testar.
          </p>
        </div>
      )}

      <div>
        <label className={labelCls} htmlFor="email-teste-destino">
          Enviar teste para
        </label>
        <input
          id="email-teste-destino"
          type="email"
          autoComplete="email"
          placeholder="voce@suaempresa.com.br"
          className={inputCls}
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setResultado(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && podeEnviar) enviar();
          }}
        />
        <p className="mt-1 text-xs text-navy-100/40">
          Use um endereço seu. A mensagem não contém nenhum dado do sistema.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={enviar}
          disabled={!podeEnviar}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
        >
          {enviando ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Mail className="h-4 w-4" />
          )}
          {enviando ? "Enviando..." : "Enviar teste"}
        </button>
      </div>

      {resultado && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-lg border p-3 ${
            resultado.ok
              ? "border-emerald-400/30 bg-emerald-400/10"
              : "border-red-400/30 bg-red-400/10"
          }`}
        >
          {resultado.ok ? (
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          )}
          <p
            className={`text-xs ${resultado.ok ? "text-emerald-100" : "text-red-100"}`}
          >
            {resultado.texto}
          </p>
        </div>
      )}
    </div>
  );
}
