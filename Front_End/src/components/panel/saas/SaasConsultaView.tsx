"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent, CardHeader } from "@frontend/components/ui/Card";
import { DataTable } from "@frontend/components/ui/DataTable";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@frontend/components/ui/Tooltip";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import { SaldoIaCard } from "./organizacoes/SaldoIaCard";
import { OrganizacaoGestao } from "./organizacoes/OrganizacaoGestao";
import type {
  SaasAdminCatalog,
  SaasAdminOrganizationDetail,
  SaasAdminOrganizationList,
  SaasAdminOrganizationListItem,
} from "@backend/lib/saas-catalog/types";

const PAGE_SIZE = 20;

function formatWhen(iso: string | null): string {
  if (!iso) return "Sem data";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function blockedLabel(code: string | null): string {
  if (code === "LIMITS_NOT_APPROVED") {
    return "Versão concedida ainda não está publicada.";
  }
  if (code === "SCOPE_MISMATCH") {
    return "Concessão fora da regra desta fase.";
  }
  if (code === "NOT_FOUND") return "Produto não concedido.";
  return "Direito indisponível.";
}

function VersionBadge({ published }: { published: boolean }) {
  return (
    <Badge variant={published ? "success" : "warning"} size="sm">
      {published ? "Publicada" : "Rascunho"}
    </Badge>
  );
}

/** Aba Organizações da Gestão SaaS (Feature-019). */
export const SAAS_ORGANIZATIONS_PATH = "/dashboard/saas/organizacoes";

export function SaasConsultaView({
  organizationId,
  basePath = SAAS_ORGANIZATIONS_PATH,
  standalone = false,
  manage = false,
}: {
  organizationId?: string;
  /** Prefixo dos links da lista e do "Voltar". Padrão: aba da Gestão SaaS. */
  basePath?: string;
  /** Fora da Gestão SaaS (card em Configurações) o título da tela é o h1. */
  standalone?: boolean;
  /** Gestão SaaS: o detalhe ganha equipe, histórico e concessões. */
  manage?: boolean;
}) {
  const Title = standalone ? "h1" : "h2";
  const [catalog, setCatalog] = useState<SaasAdminCatalog | null>(null);
  const [list, setList] = useState<SaasAdminOrganizationList | null>(null);
  const [detail, setDetail] = useState<SaasAdminOrganizationDetail | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [missing, setMissing] = useState(false);
  const [reload, setReload] = useState(0);
  // Recarga depois de uma ação: mantém a tela montada (sem piscar o esqueleto).
  const softReload = useRef(false);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [product, setProduct] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const controller = new AbortController();
    if (!softReload.current) setLoading(true);
    softReload.current = false;
    setError(false);
    setForbidden(false);
    setMissing(false);
    const run = async () => {
      try {
        if (organizationId) {
          const res = await fetch(
            `/api/painel/saas/organizacoes/${encodeURIComponent(organizationId)}`,
            { signal: controller.signal },
          );
          if (res.status === 401 || res.status === 403) {
            setForbidden(true);
            return;
          }
          if (res.status === 404) {
            setMissing(true);
            return;
          }
          if (!res.ok) throw new Error("api");
          setDetail((await res.json()) as SaasAdminOrganizationDetail);
          return;
        }
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
        });
        if (q) params.set("q", q);
        if (product) params.set("product", product);
        const [catalogRes, listRes] = await Promise.all([
          fetch("/api/painel/saas/catalogo", { signal: controller.signal }),
          fetch(`/api/painel/saas/organizacoes?${params}`, {
            signal: controller.signal,
          }),
        ]);
        if (
          catalogRes.status === 401 ||
          catalogRes.status === 403 ||
          listRes.status === 401 ||
          listRes.status === 403
        ) {
          setForbidden(true);
          return;
        }
        if (!catalogRes.ok || !listRes.ok) throw new Error("api");
        setCatalog((await catalogRes.json()) as SaasAdminCatalog);
        setList((await listRes.json()) as SaasAdminOrganizationList);
      } catch (caught) {
        if (caught instanceof Error && caught.name === "AbortError") return;
        setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void run();
    return () => controller.abort();
  }, [organizationId, page, q, product, reload]);

  const columns = useMemo<ColumnDef<SaasAdminOrganizationListItem>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Organização",
        cell: ({ row }) => (
          <Link
            href={`${basePath}/${row.original.id}`}
            className="font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            {row.original.name}
          </Link>
        ),
      },
      {
        id: "products",
        header: "Produtos",
        cell: ({ row }) =>
          row.original.products.length === 0 ? (
            "—"
          ) : (
            <span className="flex flex-wrap items-center gap-1">
              {row.original.products.map((item) => (
                <span key={item.key} className="inline-flex items-center gap-1">
                  {item.name}
                  {item.exempt ? (
                    <Badge variant="success">
                      Isento
                      {item.exemptEndsAt
                        ? ` até ${formatWhen(item.exemptEndsAt)}`
                        : " (sem prazo)"}
                    </Badge>
                  ) : null}
                </span>
              ))}
            </span>
          ),
      },
      {
        id: "version",
        header: "Versão",
        cell: ({ row }) =>
          row.original.products
            .map((item) => String(item.versionNumber))
            .join(", ") || "—",
      },
      {
        id: "promotion",
        header: "Fim da promoção",
        cell: ({ row }) => {
          const ends = row.original.products.find(
            (item) => item.promotionEndsAt,
          )?.promotionEndsAt;
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="cursor-help">
                  {ends ? formatWhen(ends) : "Sem promoção"}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                Data gravada na concessão. Esta tela não recalcula a duração.
              </TooltipContent>
            </Tooltip>
          );
        },
      },
    ],
    [basePath],
  );

  const totalPages = list
    ? Math.max(1, Math.ceil(list.total / list.pageSize))
    : 1;

  return (
    <TooltipProvider delayDuration={200}>
      <PanelPage className="mx-auto max-w-6xl space-y-4 overflow-x-hidden text-white">
        <header className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-cyan-300">
            {manage && organizationId ? "Organização" : "Somente leitura"}
          </p>
          <Title className="text-lg font-semibold">
            {detail ? detail.name : "Catálogo SaaS"}
          </Title>
          <p className="max-w-2xl text-sm text-navy-100/70">
            Produtos, organizações e direitos calculados no servidor. Versão sem
            limite aprovado permanece rascunho. Esta tela não publica nem cobra.
          </p>
        </header>

        {organizationId ? (
          <Link
            href={basePath}
            className="inline-flex text-sm font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            Voltar à lista
          </Link>
        ) : null}

        {loading ? (
          <div aria-busy="true" aria-live="polite" className="space-y-3">
            <Skeleton className="h-8 w-48 bg-white/10" />
            <Skeleton className="h-28 w-full bg-white/10" />
            <span className="sr-only">Carregando consulta</span>
          </div>
        ) : null}

        {!loading && forbidden ? (
          <p role="alert" className="text-sm text-orange-200">
            Sua sessão não tem acesso a esta consulta.
          </p>
        ) : null}

        {!loading && error ? (
          <div role="alert" className="space-y-3">
            <p className="text-sm text-orange-200">
              Não foi possível carregar a consulta.
            </p>
            <Button
              type="button"
              variant="outline"
              className="text-orange-300"
              onClick={() => setReload((value) => value + 1)}
            >
              Tentar de novo
            </Button>
          </div>
        ) : null}

        {!loading && missing ? (
          <p role="status" className="text-sm text-navy-100/70">
            Organização não encontrada.
          </p>
        ) : null}

        {!loading && !forbidden && !error && !organizationId && catalog ? (
          <Card className="border-white/10 bg-white/5 text-white">
            <CardHeader className="space-y-1">
              <h2 className="text-base font-semibold">Produtos gravados</h2>
              <p className="text-sm text-navy-100/70">
                Rascunho não se publica nesta tela.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {catalog.products.length === 0 ? (
                <p className="text-sm text-navy-100/70">
                  Nenhum produto gravado.
                </p>
              ) : (
                catalog.products.map((productRow) => (
                  <section key={productRow.key} className="space-y-2">
                    <h3 className="text-sm font-semibold">{productRow.name}</h3>
                    <p className="text-xs text-navy-100/60">
                      Módulos:{" "}
                      {productRow.modules.map((item) => item.name).join(", ") ||
                        "nenhum"}
                    </p>
                    <ul className="flex flex-wrap gap-2">
                      {productRow.versions.map((version) => (
                        <li
                          key={version.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <span>Versão {version.versionNumber}</span>
                          <VersionBadge published={version.published} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </CardContent>
          </Card>
        ) : null}

        {!loading && !forbidden && !error && !organizationId ? (
          <section className="space-y-3">
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                setPage(1);
                setQ(qInput.trim());
              }}
            >
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-navy-100/70">
                Nome
                <input
                  value={qInput}
                  onChange={(event) => setQInput(event.target.value)}
                  maxLength={80}
                  className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                />
              </label>
              <label className="flex w-full flex-col gap-1 text-xs text-navy-100/70 sm:w-56">
                Produto
                <select
                  value={product}
                  onChange={(event) => {
                    setProduct(event.target.value);
                    setPage(1);
                  }}
                  className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                >
                  <option value="">Todos</option>
                  <option value="leadforge_flow">LeadForge Flow</option>
                  <option value="erp_juridico">Legispro</option>
                </select>
              </label>
              <Button
                type="submit"
                variant="outline"
                className="text-orange-300"
              >
                Filtrar
              </Button>
            </form>

            {list && list.total === 0 ? (
              <p className="text-sm text-navy-100/70">
                Nenhuma organização encontrada.
              </p>
            ) : null}

            {list && list.items.length > 0 ? (
              <>
                <div
                  data-testid="saas-tabela"
                  className="hidden min-w-0 max-w-full md:block"
                >
                  <DataTable
                    columns={columns}
                    data={list.items}
                    getRowId={(row) => row.id}
                    emptyMessage="Nenhuma organização encontrada."
                  />
                </div>
                <ul data-testid="saas-cartoes" className="space-y-3 md:hidden">
                  {list.items.map((item) => (
                    <li key={item.id}>
                      <Card className="border-white/10 bg-white/5 text-white">
                        <CardContent className="space-y-2 p-4">
                          <Link
                            href={`${basePath}/${item.id}`}
                            className="font-medium text-cyan-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
                          >
                            {item.name}
                          </Link>
                          <p className="break-words text-sm text-navy-100/80">
                            {item.products
                              .map(
                                (productRow) =>
                                  `${productRow.name} · versão ${productRow.versionNumber}${productRow.exempt ? " · Isento" : ""}`,
                              )
                              .join(" · ") || "Sem produto"}
                          </p>
                          <p className="text-xs text-navy-100/60">
                            Promoção até{" "}
                            {formatWhen(
                              item.products.find(
                                (productRow) => productRow.promotionEndsAt,
                              )?.promotionEndsAt ?? null,
                            )}
                          </p>
                        </CardContent>
                      </Card>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={page <= 1}
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                  >
                    Anterior
                  </Button>
                  <span className="text-xs text-navy-100/70">
                    Página {page} de {totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={page >= totalPages}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    Próxima
                  </Button>
                </div>
              </>
            ) : null}
          </section>
        ) : null}

        {!loading && !forbidden && !error && detail
          ? detail.products.map((productRow) => (
              <Card
                key={productRow.key}
                className="border-white/10 bg-white/5 text-white"
              >
                <CardHeader className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">
                      {productRow.name}
                    </h2>
                    <VersionBadge
                      published={productRow.offerVersion.published}
                    />
                  </div>
                  <p className="text-sm text-navy-100/70">
                    Versão {productRow.offerVersion.versionNumber}
                    {productRow.offerVersion.publishedAt
                      ? ` · publicada em ${formatWhen(productRow.offerVersion.publishedAt)}`
                      : ""}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div>
                    <h3 className="mb-1 font-medium">Promoção gravada</h3>
                    {productRow.promotions.length === 0 ? (
                      <p className="text-navy-100/70">Sem promoção.</p>
                    ) : (
                      <ul className="space-y-1 text-navy-100/80">
                        {productRow.promotions.map((promotion) => (
                          <li key={promotion.startsAt}>
                            {formatWhen(promotion.startsAt)} até{" "}
                            {formatWhen(promotion.endsAt)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="mb-1 font-medium">Pacotes simulados</h3>
                    {productRow.packages.length === 0 ? (
                      <p className="text-navy-100/70">Nenhum pacote.</p>
                    ) : (
                      <ul className="space-y-1">
                        {productRow.packages.map((row) => (
                          <li key={`${row.packageCode}-${row.standing}`}>
                            {row.packageCode} · {row.standing} ·{" "}
                            {row.simulated ? "simulado" : "não simulado"}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="mb-1 font-medium">Avulsos simulados</h3>
                    {productRow.addons.length === 0 ? (
                      <p className="text-navy-100/70">Nenhum avulso.</p>
                    ) : (
                      <ul className="space-y-1">
                        {productRow.addons.map((row) => (
                          <li key={`${row.moduleKey}-${row.stack}`}>
                            {row.moduleKey} · {row.stack} · {row.standing} ·{" "}
                            {row.simulated ? "simulado" : "não simulado"}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="mb-1 font-medium">
                      Direito calculado em {formatWhen(detail.calculatedAt)}
                    </h3>
                    {productRow.rights ? (
                      <ul className="space-y-2">
                        {productRow.rights.modules.map((item) => (
                          <li key={item.moduleKey} className="break-words">
                            {item.moduleKey}: {item.access}. Criar{" "}
                            {item.canCreate ? "sim" : "não"}. Ler{" "}
                            {item.canRead ? "sim" : "não"}. Exportar{" "}
                            {item.canExport ? "sim" : "não"}.
                          </li>
                        ))}
                        <li>
                          Cobrança: não gera fatura. Promoção em vigor:{" "}
                          {productRow.rights.promotionApplies ? "sim" : "não"}.
                        </li>
                      </ul>
                    ) : (
                      <p>{blockedLabel(productRow.rightsBlocked)}</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          : null}

        {manage &&
        organizationId &&
        !loading &&
        !forbidden &&
        !error &&
        detail ? (
          <>
            <OrganizacaoGestao
              organizationId={organizationId}
              detail={detail}
              onChanged={() => {
                softReload.current = true;
                setReload((n) => n + 1);
              }}
            />
            <SaldoIaCard organizationId={organizationId} />
          </>
        ) : null}
      </PanelPage>
    </TooltipProvider>
  );
}
