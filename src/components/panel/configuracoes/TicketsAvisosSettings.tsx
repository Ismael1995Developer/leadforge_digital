"use client";

import { useEffect, useState } from "react";
import { Check, Info, Loader2 } from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

/**
 * Para onde vai o aviso de novo chamado.
 *
 * É outro cadastro que o de aprovação, e a tela não os mistura: quem recebe
 * aqui é a EQUIPE que vai triar; o aprovador (outro card) é quem autoriza
 * gasto e muitas vezes é alguém do cliente. Um mesmo campo para os dois
 * mandaria pedido de autorização à equipe, ou o chamado do cliente ao
 * aprovador.
 *
 * Vazio é válido: o espaço continua usando o endereço padrão de antes.
 */
export function TicketsAvisosSettings() {
  const [email, setEmail] = useState("");
  const [salvo, setSalvo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/painel/tickets/avisos")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setEmail(j.newTicketEmail ?? "");
        setSalvo(j.newTicketEmail ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setOk(false);
    try {
      const res = await fetch("/api/painel/tickets/avisos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newTicketEmail: email.trim() || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar");
      setEmail(json.newTicketEmail ?? "");
      setSalvo(json.newTicketEmail ?? null);
      setOk(true);
      setTimeout(() => setOk(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-navy-100/40">Carregando...</p>;
  }

  const semMudanca = (email.trim() || null) === salvo;

  return (
    <div className="max-w-xl space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5">
      <p className="text-sm text-navy-100/60">
        Toda vez que uma OS é criada, este endereço recebe um e-mail com o
        número da OS, o título, a categoria, a prioridade informada, a data e o
        link para abri-la no painel.
      </p>

      <div>
        <label className={labelCls} htmlFor="aviso-novo-chamado">
          E-mail que recebe os novos chamados
        </label>
        <input
          id="aviso-novo-chamado"
          type="email"
          autoComplete="off"
          placeholder="atendimento@suaempresa.com.br"
          className={inputCls}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <p className="mt-1 text-xs text-navy-100/40">
          Um único endereço. Em branco, vale o endereço padrão do espaço.
        </p>
      </div>

      <p className="flex items-start gap-2 rounded-lg border border-white/10 bg-navy-950/40 p-3 text-xs text-navy-100/60">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Este e-mail é da equipe que faz a triagem — não é o aprovador. Quem
          autoriza o gasto se cadastra em{" "}
          <strong className="text-navy-100/80">Chamados — Aprovação</strong>. A
          equipe também é avisada dentro do painel, pelo sino.
        </span>
      </p>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="flex items-center gap-3 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={saving || semMudanca}
          className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? "Salvando..." : "Salvar"}
        </button>
        {ok && (
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
            <Check className="h-3.5 w-3.5" /> Salvo!
          </span>
        )}
      </div>
    </div>
  );
}
