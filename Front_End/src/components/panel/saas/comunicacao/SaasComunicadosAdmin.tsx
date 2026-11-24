"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import {
  CATEGORY_LABEL,
  CLIENT_CATEGORIES,
  type ClientCategory,
} from "@backend/lib/saas-client-notifications/types";
import type {
  BroadcastDTO,
  BroadcastState,
} from "@backend/lib/saas-client-notifications/broadcast";
import { toIso } from "../dates";

const URL_BASE = "/api/painel/saas/comunicados";

const KINDS = [
  { key: "NOTICE", label: "Aviso" },
  { key: "MAINTENANCE", label: "Manutenção" },
  { key: "NEWS", label: "Novidade" },
] as const;
const PRODUTOS = [
  { key: "leadforge_flow", label: "LeadForge Flow" },
  { key: "erp_juridico", label: "LegisPro" },
] as const;
const PACOTES = [
  { key: "free", label: "Free" },
  { key: "plus", label: "Plus" },
  { key: "premium", label: "Premium" },
] as const;

const STATE_LABEL: Record<BroadcastState, string> = {
  DRAFT: "Rascunho",
  SCHEDULED: "Agendado",
  LIVE: "No ar",
  ENDED: "Encerrado",
  CANCELED: "Cancelado",
};
const STATE_VARIANT = {
  DRAFT: "default",
  SCHEDULED: "warning",
  LIVE: "success",
  ENDED: "default",
  CANCELED: "default",
} as const;

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const VAZIO = {
  kind: "NOTICE" as string,
  category: "SYSTEM" as ClientCategory,
  title: "",
  body: "",
  href: "",
  products: [] as string[],
  packages: [] as string[],
  startsAt: "",
  endsAt: "",
  priority: 0,
  critical: false,
  sendEmail: false,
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
}

function alternar(lista: string[], valor: string) {
  return lista.includes(valor)
    ? lista.filter((x) => x !== valor)
    : [...lista, valor];
}

/**
 * Comunicados ao cliente SaaS (Feature-053.2): aviso, manutenção ou novidade
 * com público, janela e prioridade. Publicado, o servidor entrega à central de
 * cada organização elegível; aqui só se compõe e se acompanha. Vazio em
 * produtos ou pacotes = todos.
 */
export function SaasComunicadosAdmin() {
  const [itens, setItens] = useState<BroadcastDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState(VAZIO);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(URL_BASE);
      if (!res.ok) throw new Error("api");
      setItens(((await res.json()) as { items: BroadcastDTO[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar os comunicados.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    try {
      await fn();
      setErro(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setOcupado(false);
    }
  };

  const criar = () =>
    executar(async () => {
      await enviar(URL_BASE, "POST", {
        kind: form.kind,
        category: form.category,
        title: form.title,
        body: form.body,
        href: form.href.trim() || null,
        products: form.products,
        packages: form.packages,
        startsAt: toIso(form.startsAt) ?? new Date().toISOString(),
        endsAt: toIso(form.endsAt),
        priority: form.priority,
        critical: form.critical,
        sendEmail: form.sendEmail,
      });
      setForm(VAZIO);
    });

  const pronto =
    form.title.trim().length > 0 && form.body.trim().length > 0 && !ocupado;

  return (
    <section aria-labelledby="com-titulo" className="space-y-6">
      <div>
        <h2 id="com-titulo" className="text-lg font-semibold">
          Comunicados
        </h2>
        <p className="text-sm text-navy-100/70">
          Avisos, manutenções e novidades que chegam ao sino do cliente. Só o
          texto simples é entregue; o link precisa ser um caminho do próprio
          produto. No LegisPro o sino só mostra as categorias Financeiro e
          Sistema; para o LegisPro, use uma delas.
        </p>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}

      <Card>
        <CardContent className="space-y-4">
          <h3 className="font-medium">Novo comunicado</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="com-tipo">Tipo</Label>
              <select
                id="com-tipo"
                className={fieldCls}
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value })}
              >
                {KINDS.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="com-categoria">Categoria no sino</Label>
              <select
                id="com-categoria"
                className={fieldCls}
                value={form.category}
                onChange={(e) =>
                  setForm({
                    ...form,
                    category: e.target.value as ClientCategory,
                  })
                }
              >
                {CLIENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="com-titulo-campo">Título (até 120)</Label>
            <Input
              id="com-titulo-campo"
              maxLength={120}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="com-texto">Texto (até 500)</Label>
            <textarea
              id="com-texto"
              className={fieldCls}
              rows={3}
              maxLength={500}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="com-link">Link interno (opcional)</Label>
            <Input
              id="com-link"
              placeholder="/flow/ajuda ou /painel/clientes"
              value={form.href}
              onChange={(e) => setForm({ ...form, href: e.target.value })}
            />
          </div>

          <fieldset className="space-y-1">
            <legend className="text-sm">
              Produtos (nenhum marcado = todos)
            </legend>
            <div className="flex flex-wrap gap-4">
              {PRODUTOS.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.products.includes(p.key)}
                    onChange={() =>
                      setForm({
                        ...form,
                        products: alternar(form.products, p.key),
                      })
                    }
                  />
                  {p.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="text-sm">Planos (nenhum marcado = todos)</legend>
            <div className="flex flex-wrap gap-4">
              {PACOTES.map((p) => (
                <label key={p.key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.packages.includes(p.key)}
                    onChange={() =>
                      setForm({
                        ...form,
                        packages: alternar(form.packages, p.key),
                      })
                    }
                  />
                  {p.label}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="com-inicio">Começa em (vazio = agora)</Label>
              <input
                id="com-inicio"
                type="datetime-local"
                className={fieldCls}
                value={form.startsAt}
                onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="com-fim">Vale até (vazio = sem validade)</Label>
              <input
                id="com-fim"
                type="datetime-local"
                className={fieldCls}
                value={form.endsAt}
                onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.priority === 1}
                onChange={(e) =>
                  setForm({ ...form, priority: e.target.checked ? 1 : 0 })
                }
              />
              Prioridade alta
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.critical}
                onChange={(e) =>
                  setForm({ ...form, critical: e.target.checked })
                }
              />
              Crítico (ignora o desligar do cliente)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.sendEmail}
                onChange={(e) =>
                  setForm({ ...form, sendEmail: e.target.checked })
                }
              />
              Enviar também por e-mail ao titular
            </label>
          </div>
          <Button type="button" disabled={!pronto} onClick={() => void criar()}>
            Salvar como rascunho
          </Button>
        </CardContent>
      </Card>

      {!itens && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {itens && itens.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum comunicado ainda.
        </p>
      )}
      {itens && itens.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {itens.map((b) => (
            <li key={b.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.title}</span>
                  <Badge variant={STATE_VARIANT[b.state]}>
                    {STATE_LABEL[b.state]}
                  </Badge>
                  {b.critical && <Badge variant="warning">Crítico</Badge>}
                  {b.sendEmail && <Badge variant="default">E-mail</Badge>}
                </div>
                <div className="flex gap-2">
                  {b.state === "DRAFT" && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        disabled={ocupado}
                        onClick={() =>
                          void executar(() =>
                            enviar(`${URL_BASE}/${b.id}/publicar`, "POST"),
                          )
                        }
                      >
                        Publicar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={ocupado}
                        onClick={() =>
                          void executar(() =>
                            enviar(`${URL_BASE}/${b.id}`, "DELETE"),
                          )
                        }
                      >
                        Excluir
                      </Button>
                    </>
                  )}
                  {(b.state === "SCHEDULED" || b.state === "LIVE") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(() =>
                          enviar(`${URL_BASE}/${b.id}/cancelar`, "POST"),
                        )
                      }
                    >
                      Cancelar
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-sm text-navy-100/80">{b.body}</p>
              <p className="text-xs text-navy-100/60">
                {CATEGORY_LABEL[b.category as ClientCategory] ?? b.category} ·{" "}
                {b.products.length
                  ? b.products.join(", ")
                  : "todos os produtos"}{" "}
                ·{" "}
                {b.packages.length ? b.packages.join(", ") : "todos os planos"}{" "}
                · de {new Date(b.startsAt).toLocaleString("pt-BR")}
                {b.endsAt
                  ? ` até ${new Date(b.endsAt).toLocaleString("pt-BR")}`
                  : ""}{" "}
                · entregue a {b.delivered}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
