"use client";

/**
 * Suporte do cliente SaaS (Feature-019.8): abrir um chamado (algo errado,
 * financeiro e cobranças, planos e valores, descontos e cupons) e acompanhar o
 * andamento. O servidor decide a organização, o status e o protocolo; a tela
 * só mostra. A equipe responde por e-mail, no endereço da conta.
 */

import { useRef, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_STATUS_LABEL,
  type SupportCategory,
  type SupportRequestDTO,
  type SupportRequestDetailDTO,
  type SupportStatusKey,
} from "@backend/lib/saas-support/types";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const fieldCls =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2";

const STATUS_VARIANT: Record<
  SupportStatusKey,
  "default" | "success" | "warning" | "info"
> = {
  RECEIVED: "info",
  OPEN: "info",
  IN_PROGRESS: "info",
  WAITING: "warning",
  RESOLVED: "success",
  CANCELLED: "default",
};

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(d);
}

const newKey = () => `flow-${crypto.randomUUID().replace(/-/g, "")}`;

export function FlowSuporte() {
  const lista = useFlowResource<{ items: SupportRequestDTO[] }>(
    "/api/flow/chamados",
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Suporte</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Algo errado, dúvida sobre cobrança, planos, descontos ou cupons? Conte
          aqui. A equipe responde por e-mail, no endereço da sua conta.
        </p>
      </div>

      <NovoChamado onCreated={lista.reload} />

      <section aria-labelledby="meus-chamados" className="space-y-3">
        <h2 id="meus-chamados" className="text-lg font-semibold">
          Seus chamados
        </h2>
        {lista.value.state === "loading" ? <LoadingBlock /> : null}
        {lista.value.state === "error" ? (
          <ErrorBlock error={lista.value.error} onRetry={lista.reload} />
        ) : null}
        {lista.value.state === "ready" &&
        lista.value.data.items.length === 0 ? (
          <EmptyBlock
            title="Nenhum chamado ainda"
            hint="Quando você abrir um, ele aparece aqui com o andamento."
          />
        ) : null}
        {lista.value.state === "ready" && lista.value.data.items.length > 0 ? (
          <ul className="space-y-2">
            {lista.value.data.items.map((item) => (
              <Chamado key={item.id} item={item} />
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

function NovoChamado({ onCreated }: { onCreated: () => void }) {
  const [category, setCategory] = useState<SupportCategory>("PROBLEM");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState(false);
  // A mesma chave vale até o envio dar certo: duplo clique não abre dois.
  const key = useRef<string | null>(null);

  const invalid = subject.trim().length < 3 || description.trim().length < 10;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending || invalid) return;
    key.current ??= newKey();
    setSending(true);
    setError(null);
    setDone(false);
    const res = await flowFetch<{ request: SupportRequestDTO }>(
      "/api/flow/chamados",
      jsonInit("POST", {
        category,
        subject: subject.trim(),
        description: description.trim(),
        idempotencyKey: key.current,
      }),
    );
    setSending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    key.current = null;
    setSubject("");
    setDescription("");
    setDone(true);
    onCreated();
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border border-border p-4"
      aria-label="Abrir chamado"
    >
      <h2 className="text-lg font-semibold">Abrir um chamado</h2>
      <div>
        <label htmlFor="suporte-assunto-tipo" className="mb-1 block text-sm">
          Sobre o quê?
        </label>
        <select
          id="suporte-assunto-tipo"
          className={fieldCls}
          value={category}
          onChange={(e) => setCategory(e.target.value as SupportCategory)}
        >
          {SUPPORT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {SUPPORT_CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="suporte-assunto" className="mb-1 block text-sm">
          Assunto
        </label>
        <input
          id="suporte-assunto"
          className={fieldCls}
          maxLength={120}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="suporte-descricao" className="mb-1 block text-sm">
          O que aconteceu? (mínimo 10 caracteres)
        </label>
        <textarea
          id="suporte-descricao"
          className={fieldCls}
          rows={4}
          maxLength={2000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.status === 429
            ? "Você abriu muitos chamados em pouco tempo. Tente de novo mais tarde."
            : error.message}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-emerald-700">
          Chamado enviado. Ele aparece abaixo e a equipe responde por e-mail.
        </p>
      ) : null}
      <Button type="submit" disabled={sending || invalid}>
        {sending ? "Enviando…" : "Enviar chamado"}
      </Button>
    </form>
  );
}

function Chamado({ item }: { item: SupportRequestDTO }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<SupportRequestDetailDTO | null>(null);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !detail) {
      const res = await flowFetch<{ request: SupportRequestDetailDTO }>(
        `/api/flow/chamados/${item.id}`,
      );
      if (res.ok) setDetail(res.data.request);
      else setFailed(true);
    }
  }

  return (
    <li className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-medium">{item.subject}</p>
          <p className="text-xs text-muted-foreground">
            {SUPPORT_CATEGORY_LABEL[item.category]} · {when(item.createdAt)}
            {item.protocol ? ` · Protocolo ${item.protocol}` : ""}
          </p>
        </div>
        <Badge variant={STATUS_VARIANT[item.status]} size="sm">
          {SUPPORT_STATUS_LABEL[item.status]}
        </Badge>
      </div>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="mt-2 text-sm underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
      >
        {open ? "Ocultar detalhes" : "Ver detalhes"}
      </button>
      {open ? (
        <div className="mt-2 text-sm">
          {detail ? (
            <p className="whitespace-pre-line">{detail.description}</p>
          ) : failed ? (
            <p role="alert" className="text-destructive">
              Não foi possível carregar os detalhes.
            </p>
          ) : (
            <p role="status" className="text-muted-foreground">
              Carregando…
            </p>
          )}
        </div>
      ) : null}
    </li>
  );
}
