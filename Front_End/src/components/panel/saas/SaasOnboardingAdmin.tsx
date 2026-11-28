"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import { ProgressBar } from "@frontend/components/panel/shared/ProgressBar";
import type {
  AdminStepDTO,
  OnboardingMetrics,
} from "@backend/lib/saas-onboarding/admin";

const PRODUTOS = [
  { key: "leadforge_flow", label: "LeadForge Flow" },
  { key: "erp_juridico", label: "LegisPro" },
] as const;

/** Rótulo de cada fato do catálogo fechado (o servidor é quem valida). */
const FATO_LABEL: Record<string, string> = {
  "flow.contact": "Existe ao menos um contato",
  "flow.deal": "Existe ao menos um negócio",
  "flow.task": "Existe ao menos uma tarefa",
  "flow.file": "Existe ao menos um arquivo",
  "flow.team": "Há mais de uma pessoa na equipe",
  "lp.office": "Dados de contato do escritório preenchidos",
  "lp.client": "Existe ao menos um cliente",
  "lp.process": "Existe ao menos um processo (cadastrado ou importado)",
  "lp.monitoring": "OAB cadastrada para o monitoramento",
  "lp.sij": "Monitoramento SIJ ativo",
  "lp.profile":
    "Perfil ideal: contato do escritório preenchido e OAB cadastrada",
};

interface Payload {
  steps: AdminStepDTO[];
  metrics: OnboardingMetrics;
  facts: Record<string, string[]>;
}

async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error("api");
}

/**
 * Passos do onboarding e métricas (Feature-052.3). Cada passo conclui por um
 * fato que o servidor verifica; aqui só se escolhe texto, link, ordem e se está
 * ativo. A tela não calcula nada: mostra o que a API devolveu.
 */
export function SaasOnboardingAdmin() {
  const [produto, setProduto] = useState<string>(PRODUTOS[0].key);
  const PRODUTO = produto;
  const PRODUTO_LABEL =
    PRODUTOS.find((p) => p.key === produto)?.label ?? produto;
  const [data, setData] = useState<Payload | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", description: "", href: "" });
  const [novo, setNovo] = useState({
    factKey: "",
    title: "",
    description: "",
    href: "",
  });

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(`/api/painel/saas/onboarding?produto=${produto}`);
      if (!res.ok) throw new Error("api");
      setData((await res.json()) as Payload);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar o onboarding.");
    }
  }, [produto]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (fn: () => Promise<void>, msg: string) => {
    setOcupado(true);
    try {
      await fn();
      await carregar();
    } catch {
      setErro(msg);
    } finally {
      setOcupado(false);
    }
  };

  const passos = (data?.steps ?? []).filter((s) => s.productKey === PRODUTO);
  const usados = new Set(passos.map((s) => s.factKey));
  const livres = (data?.facts[PRODUTO] ?? []).filter((f) => !usados.has(f));

  const mover = (i: number, d: -1 | 1) => {
    const ids = passos.map((s) => s.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void executar(
      () =>
        api("/api/painel/saas/onboarding/ordem", "PUT", {
          productKey: PRODUTO,
          ids,
        }),
      "Não foi possível reordenar.",
    );
  };

  const m = data?.metrics;

  return (
    <section aria-labelledby="onb-titulo" className="space-y-6">
      <div>
        <h2 id="onb-titulo" className="text-lg font-semibold">
          Onboarding — {PRODUTO_LABEL}
        </h2>
        <p className="text-sm text-navy-100/70">
          Cada passo se conclui sozinho quando o fato acontece na conta do
          cliente. Ninguém marca à mão.
        </p>
      </div>

      <div className="max-w-xs space-y-1">
        <Label htmlFor="onb-produto">Produto</Label>
        <select
          id="onb-produto"
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
          value={produto}
          onChange={(e) => {
            setData(null);
            setEditando(null);
            setProduto(e.target.value);
          }}
        >
          {PRODUTOS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {!data && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}

      {m && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">Organizações</p>
              <p className="text-2xl font-semibold">{m.organizations}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">Concluíram</p>
              <p className="text-2xl font-semibold">{m.completed}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">
                Abandonaram (14+ dias, parados há 7)
              </p>
              <p className="text-2xl font-semibold">{m.abandoned}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {data && passos.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum passo configurado: os clientes veem o checklist padrão.
        </p>
      )}

      {passos.length > 0 && (
        <ol className="divide-y divide-white/10 rounded-lg border border-white/10">
          {passos.map((s, i) => {
            const met = m?.steps.find((x) => x.stepId === s.id);
            const abertoAqui = editando === s.id;
            return (
              <li key={s.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    {i + 1}. {s.title}
                  </p>
                  <div className="flex items-center gap-2">
                    <Badge variant={s.active ? "default" : "warning"} size="sm">
                      {s.active ? "Ativo" : "Desativado"}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Subir ${s.title}`}
                      disabled={ocupado || i === 0}
                      onClick={() => mover(i, -1)}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Descer ${s.title}`}
                      disabled={ocupado || i === passos.length - 1}
                      onClick={() => mover(i, 1)}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-navy-100/60">
                  Conclui quando: {FATO_LABEL[s.factKey] ?? s.factKey} · Link:{" "}
                  {s.href}
                </p>
                {s.description && (
                  <p className="text-sm text-navy-100/70">{s.description}</p>
                )}
                {met && (
                  <div className="space-y-1">
                    <ProgressBar
                      percent={met.rate}
                      label={`Conclusão de ${s.title}`}
                      valueText={
                        met.rate == null
                          ? "sem organizações"
                          : `${met.rate}% (${met.done} de ${m?.organizations})`
                      }
                    />
                    <p className="text-xs text-navy-100/60">
                      {met.rate == null
                        ? "Sem dados"
                        : `${met.done} de ${m?.organizations} organizações (${met.rate}%)`}
                    </p>
                  </div>
                )}

                {abertoAqui ? (
                  <form
                    className="grid gap-3 sm:grid-cols-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void executar(async () => {
                        await api(
                          `/api/painel/saas/onboarding/${s.id}`,
                          "PATCH",
                          {
                            title: form.title,
                            description: form.description || null,
                            href: form.href,
                          },
                        );
                        setEditando(null);
                      }, "Não foi possível salvar (confira o texto e o link).");
                    }}
                  >
                    <div className="space-y-1">
                      <Label htmlFor={`t-${s.id}`}>Título</Label>
                      <Input
                        id={`t-${s.id}`}
                        required
                        maxLength={120}
                        value={form.title}
                        onChange={(e) =>
                          setForm({ ...form, title: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`h-${s.id}`}>
                        Link (caminho interno ou https)
                      </Label>
                      <Input
                        id={`h-${s.id}`}
                        required
                        maxLength={300}
                        value={form.href}
                        onChange={(e) =>
                          setForm({ ...form, href: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor={`d-${s.id}`}>Dica (opcional)</Label>
                      <Input
                        id={`d-${s.id}`}
                        maxLength={500}
                        value={form.description}
                        onChange={(e) =>
                          setForm({ ...form, description: e.target.value })
                        }
                      />
                    </div>
                    <div className="flex gap-2 sm:col-span-2">
                      <Button type="submit" size="sm" disabled={ocupado}>
                        Salvar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditando(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() => {
                        setEditando(s.id);
                        setForm({
                          title: s.title,
                          description: s.description ?? "",
                          href: s.href,
                        });
                      }}
                    >
                      <Pencil className="mr-1 h-4 w-4" aria-hidden="true" />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() =>
                        void executar(
                          () =>
                            api(
                              `/api/painel/saas/onboarding/${s.id}`,
                              "PATCH",
                              {
                                active: !s.active,
                              },
                            ),
                          "Não foi possível alterar o passo.",
                        )
                      }
                    >
                      {s.active ? "Desativar" : "Ativar"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Remover o passo "${s.title}"? O histórico de conclusão é mantido.`,
                          )
                        ) {
                          return;
                        }
                        void executar(
                          () =>
                            api(
                              `/api/painel/saas/onboarding/${s.id}`,
                              "DELETE",
                            ),
                          "Não foi possível remover o passo.",
                        );
                      }}
                    >
                      <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />
                      Remover
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {data && livres.length > 0 && (
        <Card>
          <CardHeader>
            <h3 className="text-base font-semibold">Adicionar passo</h3>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void executar(async () => {
                  await api("/api/painel/saas/onboarding", "POST", {
                    productKey: PRODUTO,
                    factKey: novo.factKey,
                    title: novo.title,
                    description: novo.description || null,
                    href: novo.href,
                  });
                  setNovo({
                    factKey: "",
                    title: "",
                    description: "",
                    href: "",
                  });
                }, "Não foi possível criar o passo (confira o texto e o link).");
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="n-fato">Conclui quando</Label>
                <select
                  id="n-fato"
                  required
                  className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  value={novo.factKey}
                  onChange={(e) =>
                    setNovo({ ...novo, factKey: e.target.value })
                  }
                >
                  <option value="">Escolha…</option>
                  {livres.map((f) => (
                    <option key={f} value={f}>
                      {FATO_LABEL[f] ?? f}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="n-titulo">Título</Label>
                <Input
                  id="n-titulo"
                  required
                  maxLength={120}
                  value={novo.title}
                  onChange={(e) => setNovo({ ...novo, title: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="n-href">Link (caminho interno ou https)</Label>
                <Input
                  id="n-href"
                  required
                  maxLength={300}
                  placeholder="/flow/crm"
                  value={novo.href}
                  onChange={(e) => setNovo({ ...novo, href: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="n-desc">Dica (opcional)</Label>
                <Input
                  id="n-desc"
                  maxLength={500}
                  value={novo.description}
                  onChange={(e) =>
                    setNovo({ ...novo, description: e.target.value })
                  }
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" size="sm" disabled={ocupado}>
                  Adicionar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
