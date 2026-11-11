"use client";

/**
 * Contatos do cliente SaaS (Feature-017.6): buscar, criar e excluir. E-mail,
 * telefone ou WhatsApp repetido volta como 409 com a lista de possíveis
 * duplicatas; a tela mostra e deixa a pessoa confirmar ("salvar mesmo assim").
 */

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import { flowFetch, jsonInit, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const BASE = "/api/painel/crm/contatos";

interface Contato {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
}

interface Duplicata {
  id: string;
  name: string;
  matchedBy: "email" | "phone" | "whatsapp";
}

const CAMPO: Record<Duplicata["matchedBy"], string> = {
  email: "e-mail",
  phone: "telefone",
  whatsapp: "WhatsApp",
};

const VAZIO = { name: "", email: "", phone: "" };

export function FlowContatos() {
  const [busca, setBusca] = useState("");
  const [lista, setLista] = useState<
    | { state: "loading" }
    | { state: "error"; error: ApiError }
    | { state: "ready"; contacts: Contato[] }
  >({ state: "loading" });
  const [form, setForm] = useState(VAZIO);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [duplicatas, setDuplicatas] = useState<Duplicata[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [excluindo, setExcluindo] = useState<string | null>(null);

  const carregar = async (q: string) => {
    const r = await flowFetch<{ contacts: Contato[] }>(
      `${BASE}${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    );
    setLista(
      r.ok
        ? { state: "ready", contacts: r.data.contacts }
        : { state: "error", error: r.error },
    );
  };

  useEffect(() => {
    const t = setTimeout(() => void carregar(busca), 250);
    return () => clearTimeout(t);
  }, [busca]);

  const salvar = async (force: boolean) => {
    setOcupado(true);
    setErro(null);
    const corpo = {
      name: form.name.trim(),
      ...(form.email.trim() ? { email: form.email.trim() } : {}),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      ...(force ? { force: true } : {}),
    };
    const r = await flowFetch(BASE, jsonInit("POST", corpo));
    setOcupado(false);
    if (r.ok) {
      setForm(VAZIO);
      setDuplicatas(null);
      await carregar(busca);
      return;
    }
    const dup = (r.error.body as { duplicates?: Duplicata[] } | undefined)
      ?.duplicates;
    if (r.error.status === 409 && dup?.length) {
      setDuplicatas(dup);
      return;
    }
    setDuplicatas(null);
    setErro(r.error);
  };

  const excluir = async (id: string) => {
    setErro(null);
    const r = await flowFetch(`${BASE}/${id}`, { method: "DELETE" });
    setExcluindo(null);
    if (!r.ok) setErro(r.error);
    else await carregar(busca);
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Contatos</h1>

      <form
        className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar(false);
        }}
      >
        {(
          [
            ["nome", "Nome", "name", "text"],
            ["email", "E-mail", "email", "email"],
            ["telefone", "Telefone", "phone", "tel"],
          ] as const
        ).map(([id, rotulo, chave, tipo]) => (
          <div key={id}>
            <label htmlFor={`contato-${id}`} className="mb-1 block text-sm">
              {rotulo}
            </label>
            <input
              id={`contato-${id}`}
              type={tipo}
              value={form[chave]}
              onChange={(e) => setForm({ ...form, [chave]: e.target.value })}
              required={chave === "name"}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
            />
          </div>
        ))}
        <div className="flex items-end">
          <Button
            variant="primaryContrast"
            type="submit"
            size="sm"
            disabled={ocupado || form.name.trim().length < 2}
          >
            Adicionar contato
          </Button>
        </div>
      </form>

      <PlanNotice error={erro} />
      {duplicatas && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-yellow-400/40 bg-yellow-400/10 p-4 text-sm"
        >
          <p className="font-semibold">Já existe um contato parecido</p>
          <ul className="list-disc pl-5">
            {duplicatas.map((d) => (
              <li key={d.id}>
                {d.name} (mesmo {CAMPO[d.matchedBy]})
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button
              variant="primaryContrast"
              type="button"
              size="sm"
              onClick={() => void salvar(true)}
              disabled={ocupado}
            >
              Salvar mesmo assim
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setDuplicatas(null)}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="busca-contato" className="mb-1 block text-sm">
          Buscar
        </label>
        <input
          id="busca-contato"
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Nome, e-mail ou telefone"
          className="h-10 w-full max-w-md rounded-md border border-border bg-background px-3 text-sm"
        />
      </div>

      {lista.state === "loading" && <LoadingBlock />}
      {lista.state === "error" && (
        <ErrorBlock error={lista.error} onRetry={() => void carregar(busca)} />
      )}
      {lista.state === "ready" && lista.contacts.length === 0 && (
        <EmptyBlock
          title={
            busca.trim() ? "Nenhum contato encontrado" : "Nenhum contato ainda"
          }
          hint={
            busca.trim()
              ? "Tente outro termo de busca."
              : "Adicione o primeiro acima."
          }
        />
      )}
      {lista.state === "ready" && lista.contacts.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {lista.contacts.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{c.name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {[c.email, c.phone ?? c.whatsapp]
                    .filter(Boolean)
                    .join(" · ") || "Sem e-mail nem telefone"}
                </p>
              </div>
              {excluindo === c.id ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => excluir(c.id)}
                  >
                    Confirmar exclusão
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setExcluindo(null)}
                  >
                    Cancelar
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setExcluindo(c.id)}
                >
                  Excluir
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
