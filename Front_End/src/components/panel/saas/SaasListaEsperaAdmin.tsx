"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import { suggestedWaitlistTexts } from "@backend/lib/saas-waitlist/legal-texts";

const BASE = "/api/painel/saas/lista-espera";

interface ListRow {
  id: string;
  productKey: string;
  slug: string;
  campaign: string;
  title: string;
  status: string;
  consentVersion: number;
  interests: string[];
  embedOrigins?: string[];
  capacity: number | null;
  counts: {
    subscribed: number;
    invited: number;
    converted: number;
    unsubscribed: number;
  };
}
interface EntryRow {
  id: string;
  name: string;
  email: string;
  instagram?: string | null;
  interest: string | null;
  status: string;
  createdAt: string;
  invitedAt: string | null;
}

const PRODUTOS = [
  { key: "erp_juridico", label: "LegisPro" },
  { key: "leadforge_flow", label: "LeadForge Flow" },
] as const;
const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Rascunho",
  OPEN: "Aberta",
  CLOSED: "Fechada",
};
const SITUACAO: Record<string, string> = {
  SUBSCRIBED: "Inscrito",
  INVITED: "Convidado",
  CONVERTED: "Virou cliente",
  UNSUBSCRIBED: "Removido",
};

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const VAZIO = {
  productKey: "erp_juridico",
  slug: "",
  campaign: "",
  title: "",
  description: "",
  purpose: "",
  consentText: "",
  interests: "",
};

async function enviar(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? "Não foi possível concluir.");
  }
  return res.json().catch(() => ({}));
}

/**
 * Lista de espera (Feature-055.3): cria e abre listas, acompanha inscritos,
 * registra convites em lote e exporta. Convidar só MARCA quem foi chamado; o
 * sistema não envia e-mail. O endereço público (slug) não muda depois de criado.
 */
export function SaasListaEsperaAdmin() {
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState(VAZIO);
  const [sel, setSel] = useState<string | null>(null);
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [situacao, setSituacao] = useState("");
  const [pagina, setPagina] = useState(1);
  const [lote, setLote] = useState(20);
  const [aviso, setAviso] = useState<string | null>(null);
  // Último lote registrado: o e-mail do convite é um segundo passo, manual.
  const [ultimoLote, setUltimoLote] = useState<string | null>(null);
  const [sites, setSites] = useState("");

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(BASE);
      if (!res.ok) throw new Error("api");
      setLists(((await res.json()) as { items: ListRow[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar as listas.");
    }
  }, []);

  const carregarInscritos = useCallback(async () => {
    if (!sel) return;
    const q = new URLSearchParams({ pagina: String(pagina) });
    if (situacao) q.set("situacao", situacao);
    const res = await fetch(`${BASE}/${sel}/inscritos?${q.toString()}`);
    if (!res.ok) return setErro("Não foi possível carregar os inscritos.");
    const j = (await res.json()) as { items: EntryRow[]; total: number };
    setEntries(j.items);
    setTotal(j.total);
  }, [sel, pagina, situacao]);

  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    void carregarInscritos();
  }, [carregarInscritos]);

  const executar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    setAviso(null);
    try {
      await fn();
      setErro(null);
      await carregar();
      await carregarInscritos();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setOcupado(false);
    }
  };

  const criar = () =>
    executar(async () => {
      await enviar(BASE, "POST", {
        productKey: form.productKey,
        slug: form.slug.trim(),
        campaign: form.campaign,
        title: form.title,
        description: form.description,
        purpose: form.purpose,
        consentText: form.consentText,
        interests: form.interests
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setForm(VAZIO);
    });

  const pronto =
    form.slug.trim().length >= 3 &&
    form.title.trim() &&
    form.description.trim() &&
    form.purpose.trim() &&
    form.consentText.trim() &&
    form.campaign.trim() &&
    !ocupado;

  const atual = lists?.find((l) => l.id === sel) ?? null;
  useEffect(() => {
    setSites((atual?.embedOrigins ?? []).join("\n"));
    setUltimoLote(null);
  }, [atual?.id, atual?.embedOrigins]);
  const sitesLista = sites
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exportUrl = (formato: "csv" | "xlsx") =>
    `${BASE}/${sel}/exportar?formato=${formato}${situacao ? `&situacao=${situacao}` : ""}`;

  return (
    <section aria-labelledby="le-titulo" className="space-y-6">
      <div>
        <h2 id="le-titulo" className="text-lg font-semibold">
          Lista de espera
        </h2>
        <p className="text-sm text-navy-100/70">
          Cada lista tem uma página pública em /lista-espera/endereço. Convidar
          só registra quem foi chamado: nenhum e-mail é enviado pelo sistema.
        </p>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {aviso && (
        <p role="status" className="text-sm text-emerald-200">
          {aviso}
        </p>
      )}

      <Card>
        <CardContent className="space-y-3">
          <h3 className="font-medium">Nova lista</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="le-produto">Produto</Label>
              <select
                id="le-produto"
                className={fieldCls}
                value={form.productKey}
                onChange={(e) =>
                  setForm({ ...form, productKey: e.target.value })
                }
              >
                {PRODUTOS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="le-slug">
                Endereço (letras minúsculas e hífen)
              </Label>
              <Input
                id="le-slug"
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="le-campanha">Campanha (uso interno)</Label>
              <Input
                id="le-campanha"
                value={form.campaign}
                onChange={(e) => setForm({ ...form, campaign: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="le-titulo-campo">Título da página</Label>
              <Input
                id="le-titulo-campo"
                maxLength={120}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="le-descricao">Descrição</Label>
            <textarea
              id="le-descricao"
              rows={2}
              maxLength={600}
              className={fieldCls}
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setForm({ ...form, ...suggestedWaitlistTexts() })}
            >
              Usar texto sugerido (finalidade e aceite)
            </Button>
            <Label htmlFor="le-finalidade">
              Finalidade (para que usaremos os dados)
            </Label>
            <textarea
              id="le-finalidade"
              rows={2}
              maxLength={400}
              className={fieldCls}
              value={form.purpose}
              onChange={(e) => setForm({ ...form, purpose: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="le-aceite">Texto do aceite</Label>
            <textarea
              id="le-aceite"
              rows={2}
              maxLength={500}
              className={fieldCls}
              value={form.consentText}
              onChange={(e) =>
                setForm({ ...form, consentText: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="le-interesses">
              Interesses (separados por vírgula, opcional)
            </Label>
            <Input
              id="le-interesses"
              value={form.interests}
              onChange={(e) => setForm({ ...form, interests: e.target.value })}
            />
          </div>
          <Button type="button" disabled={!pronto} onClick={() => void criar()}>
            Criar como rascunho
          </Button>
        </CardContent>
      </Card>

      {!lists && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {lists && lists.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma lista ainda.
        </p>
      )}
      {lists && lists.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {lists.map((l) => (
            <li key={l.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{l.title}</span>
                  <Badge variant={l.status === "OPEN" ? "success" : "default"}>
                    {STATUS_LABEL[l.status] ?? l.status}
                  </Badge>
                  <span className="text-xs text-navy-100/60">
                    /lista-espera/{l.slug}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {l.status !== "OPEN" && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(() =>
                          enviar(`${BASE}/${l.id}`, "PATCH", {
                            status: "OPEN",
                          }),
                        )
                      }
                    >
                      Abrir
                    </Button>
                  )}
                  {l.status === "OPEN" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(() =>
                          enviar(`${BASE}/${l.id}`, "PATCH", {
                            status: "CLOSED",
                          }),
                        )
                      }
                    >
                      Fechar
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSel(sel === l.id ? null : l.id);
                      setPagina(1);
                      setSituacao("");
                    }}
                  >
                    {sel === l.id ? "Ocultar inscritos" : "Ver inscritos"}
                  </Button>
                  {l.status !== "OPEN" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(() => enviar(`${BASE}/${l.id}`, "DELETE"))
                      }
                    >
                      Excluir
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs text-navy-100/70">
                {l.counts.subscribed} inscrito(s) · {l.counts.invited}{" "}
                convidado(s) · {l.counts.converted} virou cliente ·{" "}
                {l.counts.unsubscribed} removido(s)
                {l.capacity ? ` · vagas: ${l.capacity}` : ""} · aceite versão{" "}
                {l.consentVersion}
              </p>
            </li>
          ))}
        </ul>
      )}

      {atual && (
        <Card>
          <CardContent className="space-y-4">
            <div className="space-y-2 rounded-lg border border-white/10 p-3">
              <h4 className="text-sm font-medium">
                Sites autorizados a incorporar o formulário
              </h4>
              <p className="text-xs text-navy-100/70">
                Endereços https completos, sem caminho (ex.:
                https://meusite.com.br), um por linha. Sem nenhum, ninguém pode
                incorporar.
              </p>
              <textarea
                aria-label="Sites autorizados a incorporar"
                rows={3}
                className={fieldCls}
                value={sites}
                onChange={(e) => setSites(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={ocupado}
                  onClick={() =>
                    void executar(async () => {
                      await enviar(`${BASE}/${atual.id}`, "PATCH", {
                        embedOrigins: sitesLista,
                      });
                      setAviso("Sites autorizados salvos.");
                    })
                  }
                >
                  Salvar sites
                </Button>
              </div>
              {(atual.embedOrigins ?? []).length > 0 && (
                <pre className="overflow-x-auto rounded bg-navy-950/60 p-2 text-xs">
                  {`<iframe src="${typeof window === "undefined" ? "" : window.location.origin}/lista-espera/${atual.slug}/embed" title="${atual.title}" width="100%" height="520" style="border:0"></iframe>`}
                </pre>
              )}
            </div>
            <h3 className="font-medium">Inscritos — {atual.title}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="le-situacao">Situação</Label>
                <select
                  id="le-situacao"
                  className={fieldCls}
                  value={situacao}
                  onChange={(e) => {
                    setSituacao(e.target.value);
                    setPagina(1);
                  }}
                >
                  <option value="">Todas</option>
                  {Object.entries(SITUACAO).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="le-lote">
                  Convidar os mais antigos (quantidade)
                </Label>
                <Input
                  id="le-lote"
                  type="number"
                  min={1}
                  max={500}
                  value={lote}
                  onChange={(e) => setLote(Number(e.target.value))}
                />
              </div>
              <Button
                type="button"
                disabled={ocupado || lote < 1}
                onClick={() =>
                  void executar(async () => {
                    const r = (await enviar(
                      `${BASE}/${atual.id}/convidar`,
                      "POST",
                      { limit: lote },
                    )) as { invited: number; batchId: string | null };
                    setUltimoLote(r.batchId);
                    setAviso(
                      `${r.invited} pessoa(s) marcada(s) como convidada(s). O e-mail só sai quando você clicar em “Enviar e-mails do convite”.`,
                    );
                  })
                }
              >
                Registrar convite em lote
              </Button>
              {ultimoLote && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={ocupado}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "Enviar agora o e-mail de convite a todos os convidados deste lote? Quem já recebeu não recebe de novo.",
                      )
                    ) {
                      return;
                    }
                    void executar(async () => {
                      const r = (await enviar(
                        `${BASE}/${atual.id}/lotes/${ultimoLote}/enviar-emails`,
                        "POST",
                      )) as { sent: number; failed: number; skipped: number };
                      setAviso(
                        `${r.sent} e-mail(s) enviado(s), ${r.failed} com falha, ${r.skipped} já recebido(s) antes.`,
                      );
                    });
                  }}
                >
                  Enviar e-mails do convite
                </Button>
              )}
              <a
                href={exportUrl("csv")}
                className="rounded-lg border border-white/20 px-3 py-2 text-sm hover:bg-white/10"
              >
                Baixar CSV
              </a>
              <a
                href={exportUrl("xlsx")}
                className="rounded-lg border border-white/20 px-3 py-2 text-sm hover:bg-white/10"
              >
                Baixar Excel
              </a>
            </div>

            {entries.length === 0 ? (
              <p role="status" className="text-sm text-navy-100/70">
                Nenhum inscrito neste filtro.
              </p>
            ) : (
              <table className="w-full text-sm">
                <caption className="sr-only">Inscritos da lista</caption>
                <thead>
                  <tr className="text-left text-navy-100/70">
                    <th scope="col" className="py-2 font-medium">
                      Nome
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      E-mail
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Instagram
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Interesse
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Situação
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Inscrito em
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {entries.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2">{e.name}</td>
                      <td className="py-2">{e.email}</td>
                      <td className="py-2">{e.instagram ?? "—"}</td>
                      <td className="py-2">{e.interest ?? "—"}</td>
                      <td className="py-2">{SITUACAO[e.status] ?? e.status}</td>
                      <td className="py-2">
                        {new Date(e.createdAt).toLocaleDateString("pt-BR")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="flex items-center gap-3 text-sm">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={pagina <= 1}
                onClick={() => setPagina((p) => p - 1)}
              >
                Anterior
              </Button>
              <span>
                Página {pagina} · {total} no total
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={pagina * 25 >= total}
                onClick={() => setPagina((p) => p + 1)}
              >
                Próxima
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
