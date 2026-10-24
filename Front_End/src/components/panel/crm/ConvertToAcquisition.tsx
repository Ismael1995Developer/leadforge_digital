"use client";

/**
 * "Converter em Aquisição Digital" — o lead de Prospecção quis o produto
 * (CRM + IA do WhatsApp). Escolhe o pacote e o negócio passa para o funil de
 * Aquisição Digital, na etapa "Checkout iniciado". O preço sai do pacote, no
 * servidor; aqui só se escolhe qual.
 */

import { useEffect, useState } from "react";
import { ArrowRightCircle, Loader2 } from "lucide-react";
import type { SitePackageDTO } from "@backend/lib/sitePackages/types";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function ConvertToAcquisition({
  dealId,
  hasClient,
  onConverted,
}: {
  dealId: string;
  hasClient: boolean;
  onConverted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [packages, setPackages] = useState<SitePackageDTO[] | null>(null);
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // O pacote NUNCA é escolhido pela posição na lista nem pela categoria: não
  // há identificador estável do pacote "CRM + IA" (slug e nome são editáveis e
  // a categoria WhatsApp IA tem vários), então quem converte escolhe.
  const loadPackages = () =>
    fetch("/api/painel/site-packages?active=true")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const rows = ((j?.sitePackages ?? []) as SitePackageDTO[]).filter(
          (p) => p.resolvedPrice !== null && p.resolvedPrice > 0,
        );
        setPackages(rows);
        // A escolha só sobrevive se o pacote ainda estiver disponível.
        setSelected((current) =>
          rows.some((p) => p.id === current) ? current : "",
        );
      })
      .catch(() => setPackages([]));

  useEffect(() => {
    if (!open || packages) return;
    void loadPackages();
  }, [open, packages]);

  const convert = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/painel/crm/${dealId}/converter-aquisicao`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sitePackageId: selected }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Não foi possível converter o negócio.");
      }
      onConverted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao converter.");
      // O pacote pode ter sido desativado ou ficado sem preço: relê a lista e
      // limpa a escolha, em vez de deixar o usuário reenviar o mesmo pacote.
      await loadPackages();
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/20 bg-cyan-500/5 px-3 py-2.5">
        <p className="text-xs text-cyan-100/80">
          O lead quer o sistema de CRM + IA do WhatsApp? Leve-o para o funil de
          Aquisição Digital.
        </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/10"
        >
          <ArrowRightCircle className="h-4 w-4" />
          Converter em Aquisição Digital
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-cyan-400/30 bg-cyan-500/5 p-3">
      <p className="text-sm font-semibold text-white">
        Converter em Aquisição Digital
      </p>
      {!hasClient ? (
        <p className="text-xs text-amber-300">
          Vincule um cliente ao negócio e salve antes de converter.
        </p>
      ) : packages === null ? (
        <p className="flex items-center gap-2 text-xs text-navy-100/60">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando pacotes...
        </p>
      ) : packages.length === 0 ? (
        <p className="text-xs text-amber-300">
          Nenhum pacote ativo com preço. Cadastre um em Website → pacotes.
        </p>
      ) : (
        <>
          <label className="block text-xs font-medium text-navy-100/60">
            Pacote
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-cyan-400/60 focus:outline-none"
            >
              <option value="" className="bg-navy-950">
                Escolha o pacote...
              </option>
              {packages.map((p) => (
                <option key={p.id} value={p.id} className="bg-navy-950">
                  {p.name} — {brl.format(p.resolvedPrice ?? 0)}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[11px] leading-4 text-navy-100/50">
            O mesmo negócio vai para a etapa &quot;Checkout iniciado&quot;, com
            o valor do pacote. Nada é cobrado nem enviado até o cliente iniciar
            o teste de 7 dias.
          </p>
        </>
      )}
      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={saving}
          className="rounded-lg px-3 py-1.5 text-xs font-medium text-navy-100/60 hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={convert}
          disabled={saving || !hasClient || !selected}
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-navy-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Converter
        </button>
      </div>
    </div>
  );
}
