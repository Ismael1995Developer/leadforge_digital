"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import { Modal } from "@frontend/components/panel/Modal";
import { EntrarComoSuporte } from "./EntrarComoSuporte";
import { OrganizacaoCobrancas } from "./OrganizacaoCobrancas";
import { OrganizacaoIsencao } from "./OrganizacaoIsencao";
import { metricLabel, moduleLabel } from "@backend/lib/saas-catalog/labels";
import type {
  OrganizationHistoryPage,
  OrganizationHistoryRow,
  OrganizationMemberRow,
} from "@backend/lib/saas-catalog/admin-org";
import type { SaasAdminOrganizationDetail } from "@backend/lib/saas-catalog/types";

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
}

type LoadState<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; data: T };

function useJson<T>(url: string, reload: number): LoadState<T> {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("api");
        setState({ status: "ok", data: (await res.json()) as T });
      } catch (e) {
        if ((e as Error).name !== "AbortError") setState({ status: "error" });
      }
    })();
    return () => controller.abort();
  }, [url, reload]);
  return state;
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="border-white/10 bg-white/5">
      <CardContent className="space-y-3 p-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {children}
      </CardContent>
    </Card>
  );
}

function StateLine({
  state,
  onRetry,
  empty,
}: {
  state: LoadState<unknown[]> | LoadState<{ items: unknown[] }>;
  onRetry: () => void;
  empty: string;
}) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true" aria-live="polite">
        <Skeleton className="h-16 w-full bg-white/10" />
        <span className="sr-only">Carregando</span>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-orange-200">Não foi possível carregar.</p>
        <Button
          type="button"
          variant="outline"
          className="text-orange-300"
          onClick={onRetry}
        >
          Tentar de novo
        </Button>
      </div>
    );
  }
  const list = Array.isArray(state.data) ? state.data : state.data.items;
  return list.length === 0 ? (
    <p role="status" className="text-sm text-navy-100/70">
      {empty}
    </p>
  ) : null;
}

/** Membros da organização (só leitura). */
function Membros({ organizationId }: { organizationId: string }) {
  const [reload, setReload] = useState(0);
  const state = useJson<OrganizationMemberRow[]>(
    `/api/painel/saas/organizacoes/${encodeURIComponent(organizationId)}/membros`,
    reload,
  );
  return (
    <Section title="Membros">
      <StateLine
        state={state}
        onRetry={() => setReload((n) => n + 1)}
        empty="Esta organização ainda não tem equipe própria."
      />
      {state.status === "ok" && state.data.length > 0 ? (
        <ul className="divide-y divide-white/10 text-sm">
          {state.data.map((m) => (
            <li
              key={m.email}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="min-w-0 break-words">
                {m.name} <span className="text-navy-100/60">· {m.email}</span>
              </span>
              <span className="flex items-center gap-2">
                <Badge variant={m.isOwner ? "info" : "default"} size="sm">
                  {m.isOwner ? "Titular" : "Membro"}
                </Badge>
                <Badge variant={m.active ? "success" : "warning"} size="sm">
                  {m.active ? "Ativo" : "Inativo"}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

/** Histórico de concessões e cobrança, com "Carregar mais". */
function Historico({
  organizationId,
  reload,
}: {
  organizationId: string;
  reload: number;
}) {
  const [pages, setPages] = useState(1);
  const [rows, setRows] = useState<OrganizationHistoryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [retry, setRetry] = useState(0);
  const state = useJson<OrganizationHistoryPage>(
    `/api/painel/saas/organizacoes/${encodeURIComponent(organizationId)}/historico?page=${pages}`,
    reload * 1000 + retry,
  );

  useEffect(() => {
    if (state.status !== "ok") return;
    setRows((prev) =>
      state.data.page === 1
        ? state.data.items
        : [
            ...prev,
            ...state.data.items.filter((i) => !prev.some((p) => p.id === i.id)),
          ],
    );
    setHasMore(state.data.hasMore);
  }, [state]);

  // Depois de uma ação, volta à primeira página para mostrar o registro novo.
  useEffect(() => {
    setPages(1);
  }, [reload]);

  return (
    <Section title="Histórico">
      <StateLine
        state={
          state.status === "ok" && rows.length > 0
            ? { status: "ok", data: rows }
            : state
        }
        onRetry={() => setRetry((n) => n + 1)}
        empty="Nenhum registro ainda."
      />
      {rows.length > 0 ? (
        <ul className="divide-y divide-white/10 text-sm">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span>{row.label}</span>
              <span className="text-xs text-navy-100/60">
                {when(row.at)}
                {row.actorName ? ` · ${row.actorName}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {hasMore ? (
        <Button
          type="button"
          variant="ghost"
          disabled={state.status === "loading"}
          onClick={() => setPages((n) => n + 1)}
        >
          Carregar mais
        </Button>
      ) : null}
    </Section>
  );
}

type Intent =
  | {
      kind: "package";
      productKey: string;
      packageCode: "plus" | "premium";
      standing: "active" | "ended";
      periodEndsAt: string | null;
    }
  | {
      kind: "addon";
      productKey: string;
      moduleKey: string;
      stack: "grant" | "add";
      metric: string | null;
      amount: number | null;
      idempotencyKey: string;
    };

/** Conceder pacote e complemento (registro simulado, sem cobrança). */
function Acoes({
  organizationId,
  organizationName,
  detail,
  onChanged,
}: {
  organizationId: string;
  organizationName: string;
  detail: SaasAdminOrganizationDetail;
  onChanged: () => void;
}) {
  const packageLabels = usePackageLabels();
  const products = detail.products;
  const [productKey, setProductKey] = useState(products[0]?.key ?? "");
  const [packageCode, setPackageCode] = useState<"plus" | "premium">("plus");
  const [standing, setStanding] = useState<"active" | "ended">("active");
  const [endsOn, setEndsOn] = useState("");
  const [moduleKey, setModuleKey] = useState("");
  const [stack, setStack] = useState<"grant" | "add">("grant");
  const [metric, setMetric] = useState("");
  const [amount, setAmount] = useState("");
  const [intent, setIntent] = useState<Intent | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const modules = useMemo(
    () => products.find((p) => p.key === productKey)?.rights?.modules ?? [],
    [products, productKey],
  );
  const moduleChosen = moduleKey || modules[0]?.moduleKey || "";
  const metrics = useMemo(
    () =>
      Object.keys(
        modules.find((m) => m.moduleKey === moduleChosen)?.limits ?? {},
      ),
    [modules, moduleChosen],
  );

  const productLabel = products.find((p) => p.key === productKey)?.name ?? "";

  const close = useCallback(() => {
    setIntent(null);
    setError(null);
  }, []);

  async function confirm() {
    if (!intent) return;
    setSaving(true);
    setError(null);
    try {
      const path = intent.kind === "package" ? "pacote" : "complemento";
      const { kind: _kind, ...body } = intent;
      void _kind;
      const res = await fetch(
        `/api/painel/saas/organizacoes/${encodeURIComponent(organizationId)}/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const result = (await res.json()) as { created: boolean };
        setDone(
          result.created
            ? "Registrado. É uma concessão simulada: não gera cobrança."
            : "Nada mudou: o registro já existia.",
        );
        close();
        onChanged();
        return;
      }
      setError(
        res.status === 409
          ? "Há uma assinatura paga em vigor ou conflito com outra concessão. Nada foi alterado."
          : res.status === 400
            ? "O servidor recusou os dados informados."
            : "Não foi possível registrar agora. Tente de novo.",
      );
    } catch {
      setError("Não foi possível registrar agora. Tente de novo.");
    } finally {
      setSaving(false);
    }
  }

  if (products.length === 0) return null;

  return (
    <Section title="Concessões">
      <p className="text-sm text-navy-100/70">
        São registros simulados da equipe: não geram cobrança nem fatura.
      </p>
      <div className="max-w-xs">
        <label
          htmlFor="acao-produto"
          className="mb-1 block text-xs font-medium text-navy-100/60"
        >
          Produto
        </label>
        <select
          id="acao-produto"
          className={fieldCls}
          value={productKey}
          onChange={(e) => {
            setProductKey(e.target.value);
            setModuleKey("");
            setMetric("");
          }}
        >
          {products.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            setDone(null);
            setIntent({
              kind: "package",
              productKey,
              packageCode,
              standing,
              periodEndsAt:
                standing === "active" && endsOn
                  ? `${endsOn}T23:59:59.000Z`
                  : null,
            });
          }}
        >
          <h3 className="text-sm font-medium">Pacote</h3>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="acao-pacote"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Plano
              </label>
              <select
                id="acao-pacote"
                className={fieldCls}
                value={packageCode}
                onChange={(e) =>
                  setPackageCode(e.target.value as "plus" | "premium")
                }
              >
                <option value="plus">{packageLabels.plus}</option>
                <option value="premium">{packageLabels.premium}</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="acao-situacao"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Situação
              </label>
              <select
                id="acao-situacao"
                className={fieldCls}
                value={standing}
                onChange={(e) =>
                  setStanding(e.target.value as "active" | "ended")
                }
              >
                <option value="active">Conceder</option>
                <option value="ended">Encerrar</option>
              </select>
            </div>
          </div>
          {standing === "active" ? (
            <div>
              <label
                htmlFor="acao-fim"
                className="mb-1 block text-xs text-navy-100/60"
              >
                Vale até (opcional)
              </label>
              <input
                id="acao-fim"
                type="date"
                className={fieldCls}
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
              />
            </div>
          ) : null}
          <Button type="submit">Revisar pacote</Button>
        </form>

        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            setDone(null);
            setIntent({
              kind: "addon",
              productKey,
              moduleKey: moduleChosen,
              stack,
              metric: stack === "add" ? metric || metrics[0] || null : null,
              amount: stack === "add" ? Number(amount) || null : null,
              idempotencyKey: `ui-${crypto.randomUUID().replace(/-/g, "")}`,
            });
          }}
        >
          <h3 className="text-sm font-medium">Complemento</h3>
          {modules.length === 0 ? (
            <p className="text-sm text-navy-100/70">
              Sem módulo calculado para este produto.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="acao-modulo"
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Módulo
                  </label>
                  <select
                    id="acao-modulo"
                    className={fieldCls}
                    value={moduleChosen}
                    onChange={(e) => {
                      setModuleKey(e.target.value);
                      setMetric("");
                    }}
                  >
                    {modules.map((m) => (
                      <option key={m.moduleKey} value={m.moduleKey}>
                        {moduleLabel(m.moduleKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="acao-tipo"
                    className="mb-1 block text-xs text-navy-100/60"
                  >
                    Tipo
                  </label>
                  <select
                    id="acao-tipo"
                    className={fieldCls}
                    value={stack}
                    onChange={(e) =>
                      setStack(e.target.value as "grant" | "add")
                    }
                  >
                    <option value="grant">Liberar módulo</option>
                    <option value="add">Somar cota</option>
                  </select>
                </div>
              </div>
              {stack === "add" ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="acao-metrica"
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Cota
                    </label>
                    <select
                      id="acao-metrica"
                      className={fieldCls}
                      value={metric || metrics[0] || ""}
                      onChange={(e) => setMetric(e.target.value)}
                    >
                      {metrics.map((m) => (
                        <option key={m} value={m}>
                          {metricLabel(m)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="acao-quantidade"
                      className="mb-1 block text-xs text-navy-100/60"
                    >
                      Quantidade
                    </label>
                    <input
                      id="acao-quantidade"
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      className={fieldCls}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
              <Button
                type="submit"
                disabled={stack === "add" && !(Number(amount) >= 1)}
              >
                Revisar complemento
              </Button>
            </>
          )}
        </form>
      </div>

      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}

      {intent ? (
        <Modal
          title="Confirmar concessão"
          onClose={() => (saving ? undefined : close())}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={close}
                autoFocus
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant={
                  intent.kind === "package" && intent.standing === "ended"
                    ? "destructive"
                    : "primary"
                }
                disabled={saving}
                onClick={confirm}
              >
                {saving ? "Registrando…" : "Confirmar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              Organização <strong>{organizationName}</strong> · {productLabel}
            </p>
            <p>
              {intent.kind === "package"
                ? `${
                    intent.standing === "active" ? "Conceder" : "Encerrar"
                  } o plano ${packageLabels[intent.packageCode]}${
                    intent.periodEndsAt
                      ? ` até ${when(intent.periodEndsAt)}`
                      : ""
                  }.`
                : intent.stack === "grant"
                  ? `Liberar o módulo ${moduleLabel(intent.moduleKey)}.`
                  : `Somar ${intent.amount} em ${metricLabel(
                      intent.metric ?? "",
                    )} no módulo ${moduleLabel(intent.moduleKey)}.`}
            </p>
            <p className="text-navy-100/70">
              Registro simulado: não gera cobrança.
            </p>
            {error ? (
              <p role="alert" className="text-orange-200">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Section>
  );
}

/**
 * Gestão de uma organização (Feature-019.5): equipe, histórico e concessões.
 * Só aparece dentro da Gestão SaaS; o Catálogo em Configurações segue só de
 * leitura. A regra e a autorização ficam no servidor.
 */
export function OrganizacaoGestao({
  organizationId,
  detail,
  onChanged,
}: {
  organizationId: string;
  detail: SaasAdminOrganizationDetail;
  onChanged: () => void;
}) {
  const [reload, setReload] = useState(0);
  return (
    <div className="space-y-4">
      <Acoes
        organizationId={organizationId}
        organizationName={detail.name}
        detail={detail}
        onChanged={() => {
          setReload((n) => n + 1);
          onChanged();
        }}
      />
      <OrganizacaoIsencao
        organizationId={organizationId}
        products={detail.products.map((p) => ({ key: p.key, name: p.name }))}
        onChanged={() => {
          setReload((n) => n + 1);
          onChanged();
        }}
      />
      <EntrarComoSuporte
        organizationId={organizationId}
        organizationName={detail.name}
      />
      <Membros organizationId={organizationId} />
      <OrganizacaoCobrancas organizationId={organizationId} reload={reload} />
      <Historico organizationId={organizationId} reload={reload} />
    </div>
  );
}
