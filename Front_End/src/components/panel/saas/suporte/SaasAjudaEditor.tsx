"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type { AdminHelpArticleDTO } from "@backend/lib/saas-help/repository";

const VAZIO = { title: "", category: "", body: "", published: false };
const campo =
  "w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm";

/**
 * Editor da base de conhecimento (Feature-021.2), na aba Suporte da Gestão
 * SaaS. Texto puro: o que se digita aparece como texto para o cliente.
 */
export function SaasAjudaEditor() {
  const [items, setItems] = useState<AdminHelpArticleDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const [form, setForm] = useState(VAZIO);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/ajuda");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: AdminHelpArticleDTO[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar os artigos.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const enviar = async (path: string, method: string, body?: unknown) => {
    setOcupado(true);
    setErro(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok) {
        setErro("Não foi possível salvar. Confira os campos.");
        return false;
      }
      await carregar();
      return true;
    } catch {
      setErro("Não foi possível salvar.");
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = editando
      ? await enviar(`/api/painel/saas/ajuda/${editando}`, "PATCH", form)
      : await enviar("/api/painel/saas/ajuda", "POST", form);
    if (ok) {
      setForm(VAZIO);
      setEditando(null);
    }
  };

  const apagar = async (a: AdminHelpArticleDTO) => {
    if (!window.confirm(`Apagar o artigo "${a.title}"?`)) return;
    await enviar(`/api/painel/saas/ajuda/${a.id}`, "DELETE");
  };

  return (
    <section aria-labelledby="ajuda-titulo" className="space-y-4">
      <h2 id="ajuda-titulo" className="text-lg font-semibold">
        Base de conhecimento
      </h2>
      <form onSubmit={salvar} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="aj-titulo" className="mb-1 block text-sm">
              Título
            </label>
            <input
              id="aj-titulo"
              className={campo}
              value={form.title}
              maxLength={120}
              required
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="aj-assunto" className="mb-1 block text-sm">
              Assunto
            </label>
            <input
              id="aj-assunto"
              className={campo}
              value={form.category}
              maxLength={40}
              required
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </div>
        </div>
        <div>
          <label htmlFor="aj-texto" className="mb-1 block text-sm">
            Texto (sem formatação; linhas em branco separam parágrafos)
          </label>
          <textarea
            id="aj-texto"
            className={campo}
            rows={5}
            value={form.body}
            maxLength={8000}
            required
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.published}
            onChange={(e) => setForm({ ...form, published: e.target.checked })}
          />
          Publicado (visível para os clientes)
        </label>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={ocupado}>
            {editando ? "Salvar artigo" : "Criar artigo"}
          </Button>
          {editando && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditando(null);
                setForm(VAZIO);
              }}
            >
              Cancelar edição
            </Button>
          )}
        </div>
      </form>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {items === null && !erro && (
        <p role="status" className="text-sm">
          Carregando artigos…
        </p>
      )}
      {items && items.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum artigo ainda.
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {items.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{a.title}</p>
                <p className="text-xs text-navy-100/60">{a.category}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={a.published ? "success" : "default"} size="sm">
                  {a.published ? "Publicado" : "Rascunho"}
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditando(a.id);
                    setForm({
                      title: a.title,
                      category: a.category,
                      body: a.body,
                      published: a.published,
                    });
                  }}
                >
                  Editar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => apagar(a)}
                >
                  Apagar
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
