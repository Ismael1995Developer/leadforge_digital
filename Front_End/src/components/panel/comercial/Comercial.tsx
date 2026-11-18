"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Package,
  Plus,
  Trash2,
  Layers,
  Ticket,
  FileText,
  Sparkles,
  Upload,
  Download,
  Search,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import { ServicoForm } from "./ServicoForm";
import { ComboForm } from "./ComboForm";
import { WebsiteConfigForm } from "./WebsiteConfigForm";
import { SitePackagesTab } from "./SitePackagesTab";
import { CouponForm } from "./CouponForm";
import { ContractForm } from "./ContractForm";
import { ComboIAModal } from "./ComboIAModal";
import { PropostasList } from "@frontend/components/panel/propostas/PropostasList";
import { TemplatesList } from "@frontend/components/panel/templates/TemplatesList";
import { CRMBoard } from "@frontend/components/panel/crm/CRMBoard";
import {
  SERVICE_TYPE_LABELS,
  COMBO_STATUS_LABELS,
  type ServiceDTO,
  type ComboDTO,
  type ComercialTabStat,
} from "@backend/lib/comercial/types";
import type { CouponDTO } from "@backend/lib/cupons/types";
import { getServiceCategory } from "@backend/lib/precifica/categorias-servico";
import {
  CONTRACT_STATUS_LABELS,
  CONTRACT_DURATION_LABELS,
  type ContractDTO,
  type ContractListStats,
} from "@backend/lib/contratos/types";
import { PanelPage } from "@frontend/components/panel/PanelPage";
import type { SpaceConfig } from "@backend/lib/spaces/config";
import { Pager } from "@frontend/components/panel/clientes/comercial/Pager";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function priceLabel(item: {
  idealPrice: number | null;
  minPrice: number | null;
  priceNote: string | null;
}): string {
  const v = item.idealPrice ?? item.minPrice;
  if (v != null) return brl.format(v);
  return item.priceNote ?? "—";
}

type Tab =
  | "servicos"
  | "combos"
  | "combos-site"
  | "website"
  | "cupons"
  | "contratos"
  | "propostas"
  | "templates"
  | "crm";

// ---------------- Filtros e ordenação da tabela de Serviços ----------------
type ServiceSortKey = "name" | "category" | "type" | "price";
interface ServiceSort {
  key: ServiceSortKey;
  dir: "asc" | "desc";
}

/** Nome exibido da categoria (catálogo novo por id, ou legado por texto). */
function serviceCategoryName(s: ServiceDTO): string {
  return (
    (s.categoryId && getServiceCategory(s.categoryId)?.name) || s.category || ""
  );
}

/** Valor numérico usado na coluna Preço (ideal, senão mínimo). */
function servicePriceValue(s: ServiceDTO): number | null {
  return s.idealPrice ?? s.minPrice ?? null;
}

/** Status calculado do cupom no client (o backend só guarda os campos crus). */
function couponStatus(c: CouponDTO): { label: string; cls: string } {
  if (!c.active) return { label: "Inativo", cls: "text-navy-100/40" };
  const now = new Date();
  if (c.validUntil && now > new Date(c.validUntil))
    return { label: "Expirado", cls: "text-red-400" };
  if (c.validFrom && now < new Date(c.validFrom))
    return { label: "Agendado", cls: "text-amber-400" };
  if (c.usageLimit != null && c.usageCount >= c.usageLimit)
    return { label: "Esgotado", cls: "text-red-400" };
  return { label: "Ativo", cls: "text-emerald-400" };
}

export function Comercial({ space }: { space: SpaceConfig }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("servicos");
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [combos, setCombos] = useState<ComboDTO[]>([]);
  const [coupons, setCoupons] = useState<CouponDTO[]>([]);
  const [contracts, setContracts] = useState<ContractDTO[]>([]);
  // Feature-045.4: contratos paginados; indicadores de todos vêm do servidor.
  const [contractsPage, setContractsPage] = useState(1);
  const [contractsPaging, setContractsPaging] = useState({
    total: 0,
    pageSize: 20,
  });
  const [contractStats, setContractStats] = useState<ContractListStats | null>(
    null,
  );
  // Cards de número no topo — reportados pelas abas que gerenciam os próprios
  // dados (Combos Site, Propostas, Templates, CRM); as demais são derivadas
  // localmente (ver `localTabStats` abaixo), já que os dados já estão aqui.
  const [externalTabStats, setExternalTabStats] = useState<ComercialTabStat[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const firstLoad = useRef(true);

  const [newService, setNewService] = useState(false);
  const [editService, setEditService] = useState<ServiceDTO | null>(null);
  const [newCombo, setNewCombo] = useState(false);
  const [editCombo, setEditCombo] = useState<ComboDTO | null>(null);
  const [newCoupon, setNewCoupon] = useState(false);
  const [editCoupon, setEditCoupon] = useState<CouponDTO | null>(null);
  const [newContract, setNewContract] = useState(false);
  const [comboIA, setComboIA] = useState(false);
  const [importingServices, setImportingServices] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const serviceFileRef = useRef<HTMLInputElement>(null);

  // Filtros e ordenação da aba Serviços (client-side — a lista já vem inteira)
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceCategory, setServiceCategory] = useState("");
  const [serviceType, setServiceType] = useState("");
  const [serviceStatus, setServiceStatus] = useState("");
  const [serviceSort, setServiceSort] = useState<ServiceSort>({
    key: "name",
    dir: "asc",
  });

  /** Clique no cabeçalho: 1º clique ordena asc, 2º inverte (toggle). */
  const toggleServiceSort = (key: ServiceSortKey) =>
    setServiceSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" },
    );

  /** Categorias existentes na lista (inclui as legadas por texto). */
  const serviceCategoryOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of services) {
      const n = serviceCategoryName(s);
      if (n) names.add(n);
    }
    return [...names].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [services]);

  const visibleServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    const filtered = services.filter((s) => {
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !serviceCategoryName(s).toLowerCase().includes(q)
      )
        return false;
      if (serviceCategory && serviceCategoryName(s) !== serviceCategory)
        return false;
      if (serviceType && s.type !== serviceType) return false;
      if (serviceStatus === "ativo" && !s.active) return false;
      if (serviceStatus === "inativo" && s.active) return false;
      return true;
    });
    const dir = serviceSort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (serviceSort.key) {
        case "price": {
          const pa = servicePriceValue(a);
          const pb = servicePriceValue(b);
          if (pa == null && pb == null) return 0;
          if (pa == null) return 1; // sem preço sempre no fim
          if (pb == null) return -1;
          return (pa - pb) * dir;
        }
        case "category":
          return (
            serviceCategoryName(a).localeCompare(
              serviceCategoryName(b),
              "pt-BR",
            ) * dir
          );
        case "type":
          return (
            SERVICE_TYPE_LABELS[a.type].localeCompare(
              SERVICE_TYPE_LABELS[b.type],
              "pt-BR",
            ) * dir
          );
        default:
          return a.name.localeCompare(b.name, "pt-BR") * dir;
      }
    });
  }, [
    services,
    serviceSearch,
    serviceCategory,
    serviceType,
    serviceStatus,
    serviceSort,
  ]);

  const fetchAll = useCallback(async () => {
    if (firstLoad.current) {
      setLoading(true);
      firstLoad.current = false;
    }
    try {
      const [rs, rc, rcp, rct] = await Promise.all([
        fetch("/api/painel/servicos"),
        fetch("/api/painel/combos"),
        fetch("/api/painel/cupons"),
        fetch(`/api/painel/contratos?page=${contractsPage}`),
      ]);
      if (rs.ok) {
        const j = await rs.json();
        setServices(j.services ?? []);
      }
      if (rc.ok) {
        const j = await rc.json();
        setCombos(j.combos ?? []);
      }
      if (rcp.ok) {
        const j = await rcp.json();
        setCoupons(j.coupons ?? []);
      }
      if (rct.ok) {
        const j = await rct.json();
        setContracts(j.contracts ?? []);
        setContractsPaging({ total: j.total ?? 0, pageSize: j.pageSize ?? 20 });
        setContractStats(j.stats ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [contractsPage]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Evita mostrar por um instante os números da aba anterior enquanto a nova
  // (que gerencia os próprios dados) ainda não reportou os seus.
  useEffect(() => {
    setExternalTabStats([]);
  }, [tab]);

  const serviceRefs = services.map((s) => ({
    id: s.id,
    name: s.name,
    minPrice: s.minPrice,
    category: serviceCategoryName(s),
  }));

  const deleteService = async (id: string) => {
    setEditService(null);
    await fetch(`/api/painel/servicos/${id}`, { method: "DELETE" });
    fetchAll();
  };
  const deleteCombo = async (id: string) => {
    setEditCombo(null);
    await fetch(`/api/painel/combos/${id}`, { method: "DELETE" });
    fetchAll();
  };
  const deleteCoupon = async (id: string) => {
    setEditCoupon(null);
    await fetch(`/api/painel/cupons/${id}`, { method: "DELETE" });
    fetchAll();
  };

  const handleImportServices = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingServices(true);
    setImportFeedback(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/painel/servicos/importar", {
        method: "POST",
        body: fd,
      });
      const j = await res.json();
      if (res.ok) {
        const parts = [
          `${j.created} criado(s)`,
          `${j.skipped} já existente(s)`,
        ];
        if (j.errors?.length) parts.push(`${j.errors.length} com erro`);
        setImportFeedback(`Importação concluída: ${parts.join(", ")}.`);
        await fetchAll();
      } else {
        setImportFeedback(j.error ?? "Erro na importação.");
      }
    } finally {
      setImportingServices(false);
      if (serviceFileRef.current) serviceFileRef.current.value = "";
    }
  };

  const downloadServiceTemplate = () => {
    // "tipo" continua aceita (compatibilidade com planilhas antigas), mas
    // "natureza" é a coluna atual — usar as duas ao mesmo tempo numa linha
    // não é necessário, "natureza" tem prioridade quando ambas vêm preenchidas.
    // Preencher área técnica + horas estimadas SEM preencher os 3 preços faz
    // o sistema calcular o preço automaticamente pelo motor (linha 3).
    const csv =
      "nome,categoria,natureza,tipo,recorrencia,area_tecnica,horas_estimadas,complexidade,sla,tipo_cobranca,custos_diretos,prazo_padrao_dias,prazo_minimo_dias,alteracoes_incluidas,preco_minimo,preco_ideal,preco_premium,preco_mercado_minimo,preco_mercado_medio,preco_mercado_maximo,descricao,descricao_comercial,descricao_interna,ativo\n" +
      "Gestão de Redes Sociais,Redes Sociais e Conteúdo,Recorrente,,Mensal,,,,,,,,,700,1200,1800,,,,Gestão completa de posts e stories,,,Sim\n" +
      "Diagnóstico de Presença Digital,Marketing e Estratégia Digital,Avulso,,,,,,,,,,,300,450,600,,,,Análise inicial do negócio,,,Sim\n" +
      "Landing Page para Captação,Sites e Presença Digital,Avulso,,,web,8,Simples,Normal,,,5,2,2,,,,,,,Página única otimizada para conversão,,,Sim\n";
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "servicos-modelo.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  // Cards de número contextuais: cada aba mostra os seus próprios (não um
  // bloco fixo de Serviços/Combos igual pra todo mundo). Servicos/Combos/
  // Cupons/Contratos já têm os dados aqui — derivados direto. Combos Site/
  // Propostas/Templates/CRM gerenciam os próprios dados (fica cada um
  // reportando via onStatsChange, ver `externalTabStats`); Website é só
  // formulário de config, sem números pra mostrar.
  const localTabStats = useMemo((): ComercialTabStat[] => {
    switch (tab) {
      case "servicos": {
        const active = services.filter((s) => s.active).length;
        return [
          { label: "Serviços", value: String(services.length) },
          { label: "Ativos", value: String(active) },
          { label: "Inativos", value: String(services.length - active) },
        ];
      }
      case "combos": {
        const active = combos.filter((c) => c.status === "ACTIVE").length;
        const analysis = combos.filter((c) => c.status === "ANALYSIS").length;
        return [
          { label: "Combos", value: String(combos.length) },
          { label: "Ativos", value: String(active) },
          { label: "Em análise", value: String(analysis) },
        ];
      }
      case "cupons": {
        const active = coupons.filter(
          (c) => couponStatus(c).label === "Ativo",
        ).length;
        return [
          { label: "Cupons", value: String(coupons.length) },
          { label: "Ativos", value: String(active) },
          {
            label: "Inativos/expirados",
            value: String(coupons.length - active),
          },
        ];
      }
      case "contratos": {
        if (!contractStats) return [];
        return [
          { label: "Contratos", value: String(contractStats.count) },
          { label: "Assinados", value: String(contractStats.signed) },
          { label: "Valor total", value: brl.format(contractStats.total) },
        ];
      }
      default:
        return [];
    }
  }, [tab, services, combos, coupons, contractStats]);

  // Abas que gerenciam os próprios dados e reportam os stats via callback —
  // idem pro botão genérico "+Novo X" (cada uma já tem a própria ação).
  const externallyManagedTab =
    tab === "combos-site" ||
    tab === "propostas" ||
    tab === "templates" ||
    tab === "crm";
  const tabStats = externallyManagedTab ? externalTabStats : localTabStats;

  const tabBtn = (key: Tab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
        tab === key
          ? "bg-white/10 text-white"
          : "text-navy-100/60 hover:bg-white/5 hover:text-white"
      }`}
    >
      {label}
    </button>
  );

  return (
    <PanelPage>
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Package className={`h-6 w-6 ${space.accent.text}`} />
          <h1 className="text-2xl font-bold text-white">Comercial</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {tab === "combos" && (
            <button
              type="button"
              onClick={() => setComboIA(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/80 hover:bg-white/5 hover:text-white"
            >
              <Sparkles className="h-4 w-4" />
              Sugerir com IA
            </button>
          )}
          {tab === "servicos" && (
            <>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-400/30 px-4 py-2 text-sm font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10">
                <Upload className="h-4 w-4" />
                {importingServices ? "Importando..." : "Importar Excel/CSV"}
                <input
                  ref={serviceFileRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={handleImportServices}
                  disabled={importingServices}
                />
              </label>
              <button
                type="button"
                onClick={downloadServiceTemplate}
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5 hover:text-white"
              >
                <Download className="h-4 w-4" />
                Modelo CSV
              </button>
            </>
          )}
          {tab !== "website" && !externallyManagedTab && (
            <button
              type="button"
              onClick={() => {
                if (tab === "servicos") setNewService(true);
                else if (tab === "combos") setNewCombo(true);
                else if (tab === "cupons") setNewCoupon(true);
                else setNewContract(true);
              }}
              className={`inline-flex items-center gap-2 rounded-lg bg-gradient-to-r ${space.accent.badge} px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]`}
            >
              <Plus className="h-4 w-4" />
              {tab === "servicos"
                ? "Novo serviço"
                : tab === "combos"
                  ? "Novo combo"
                  : tab === "cupons"
                    ? "Novo cupom"
                    : "Novo contrato"}
            </button>
          )}
        </div>
      </div>

      {/* Stats — contextuais por aba (ver tabStats acima); Website não reporta
          nenhum (é só formulário de config), então o bloco some sozinho. */}
      {tabStats.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tabStats.map((c) => (
            <div
              key={c.label}
              className="rounded-xl border border-white/10 bg-white/5 px-4 py-3"
            >
              <p className="text-2xl font-bold text-white">{c.value}</p>
              <p className="text-xs text-navy-100/50">{c.label}</p>
            </div>
          ))}
        </div>
      )}

      {/* Abas */}
      <div className="mb-4 flex flex-wrap gap-2">
        {tabBtn("servicos", "Serviços")}
        {tabBtn("combos", "Combos")}
        {tabBtn("combos-site", "Combos Site")}
        {tabBtn("website", "Website")}
        {tabBtn("cupons", "Cupons")}
        {tabBtn("contratos", "Contratos")}
        {tabBtn("propostas", "Propostas")}
        {tabBtn("templates", "Templates")}
        {space.showCrm && tabBtn("crm", "CRM")}
      </div>

      {tab === "servicos" && importFeedback && (
        <p className="mb-4 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {importFeedback}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-navy-100/40">Carregando catálogo...</p>
      ) : tab === "servicos" ? (
        <div className="space-y-3">
          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-100/40" />
              <input
                type="text"
                value={serviceSearch}
                onChange={(e) => setServiceSearch(e.target.value)}
                placeholder="Buscar por nome ou categoria…"
                className="w-full rounded-lg border border-white/10 bg-navy-950/60 py-2 pl-9 pr-3 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40"
              />
            </div>
            <select
              value={serviceCategory}
              onChange={(e) => setServiceCategory(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="">Todas as categorias</option>
              {serviceCategoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="">Todos os tipos</option>
              {Object.entries(SERVICE_TYPE_LABELS).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <select
              value={serviceStatus}
              onChange={(e) => setServiceStatus(e.target.value)}
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none"
            >
              <option value="">Ativos e inativos</option>
              <option value="ativo">Só ativos</option>
              <option value="inativo">Só inativos</option>
            </select>
            <span className="text-xs text-navy-100/40">
              {visibleServices.length} de {services.length}
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-white/10">
            {services.length === 0 ? (
              <div className="p-12 text-center">
                <Package className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  Nenhum serviço ainda. Crie o primeiro!
                </p>
              </div>
            ) : visibleServices.length === 0 ? (
              <div className="p-12 text-center">
                <Search className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
                <p className="text-sm text-navy-100/50">
                  Nenhum serviço encontrado com esses filtros.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                    <tr>
                      {(
                        [
                          ["name", "Serviço"],
                          ["category", "Categoria"],
                          ["type", "Tipo"],
                          ["price", "Preço"],
                        ] as [ServiceSortKey, string][]
                      ).map(([key, label]) => (
                        <th key={key} className="px-4 py-3 font-medium">
                          {/* Clique ordena; clique de novo inverte (asc/desc) */}
                          <button
                            type="button"
                            onClick={() => toggleServiceSort(key)}
                            className={`inline-flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-white ${
                              serviceSort.key === key ? "text-white" : ""
                            }`}
                          >
                            {label}
                            {serviceSort.key === key ? (
                              serviceSort.dir === "asc" ? (
                                <ArrowUp className="h-3 w-3" />
                              ) : (
                                <ArrowDown className="h-3 w-3" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-40" />
                            )}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleServices.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => setEditService(s)}
                        className={`cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5 ${
                          s.active ? "" : "opacity-50"
                        }`}
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {s.name}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {serviceCategoryName(s) || "—"}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {SERVICE_TYPE_LABELS[s.type]}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {priceLabel(s)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : tab === "combos" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {combos.length === 0 ? (
            <div className="col-span-full rounded-xl border border-white/10 p-12 text-center">
              <Layers className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
              <p className="text-sm text-navy-100/50">
                Nenhum combo ainda. Crie o primeiro!
              </p>
            </div>
          ) : (
            combos.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setEditCombo(c)}
                className="rounded-xl border border-white/10 bg-white/5 p-4 text-left transition-colors hover:border-orange-400/40 hover:bg-white/10"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-white">{c.name}</h3>
                  <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-navy-100/60">
                    {COMBO_STATUS_LABELS[c.status]}
                  </span>
                </div>
                {c.audience && (
                  <p className="text-xs text-navy-100/50">{c.audience}</p>
                )}
                <p className={`mt-2 text-sm font-medium ${space.accent.text}`}>
                  {priceLabel(c)}
                </p>
                <p className="mt-1 text-[11px] text-navy-100/40">
                  {c.services.length} serviço
                  {c.services.length !== 1 ? "s" : ""}
                </p>
              </button>
            ))
          )}
        </div>
      ) : tab === "combos-site" ? (
        <SitePackagesTab onStatsChange={setExternalTabStats} />
      ) : tab === "website" ? (
        <WebsiteConfigForm />
      ) : tab === "contratos" ? (
        <div className="overflow-hidden rounded-xl border border-white/10">
          {contracts.length === 0 ? (
            <div className="p-12 text-center">
              <FileText className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
              <p className="text-sm text-navy-100/50">
                Nenhum contrato ainda. Gere o primeiro a partir de uma proposta
                aceita!
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                  <tr>
                    <th className="px-4 py-3 font-medium">Cliente</th>
                    <th className="px-4 py-3 font-medium">Vigência</th>
                    <th className="px-4 py-3 font-medium">Início–Fim</th>
                    <th className="px-4 py-3 font-medium">Valor</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {contracts.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() =>
                        router.push(`/dashboard/contratos/${c.id}`)
                      }
                      className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                    >
                      <td className="px-4 py-3 font-medium text-white">
                        {c.clientName || "—"}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {CONTRACT_DURATION_LABELS[c.duration]}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {new Date(c.startDate).toLocaleDateString("pt-BR", {
                          timeZone: "UTC",
                        })}
                        {" – "}
                        {new Date(c.endDate).toLocaleDateString("pt-BR", {
                          timeZone: "UTC",
                        })}
                      </td>
                      <td className="px-4 py-3 text-navy-100/60">
                        {brl.format(c.totalValue)}
                      </td>
                      <td className="px-4 py-3 font-medium text-navy-100/60">
                        {CONTRACT_STATUS_LABELS[c.status]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="px-4 pb-3">
            <Pager
              page={contractsPage}
              pageSize={contractsPaging.pageSize}
              total={contractsPaging.total}
              onChange={setContractsPage}
            />
          </div>
        </div>
      ) : tab === "propostas" ? (
        <PropostasList
          space={space}
          embedded
          onStatsChange={setExternalTabStats}
        />
      ) : tab === "templates" ? (
        <TemplatesList
          space={space}
          embedded
          onStatsChange={setExternalTabStats}
        />
      ) : tab === "crm" ? (
        <CRMBoard space={space} embedded onStatsChange={setExternalTabStats} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-white/10">
          {coupons.length === 0 ? (
            <div className="p-12 text-center">
              <Ticket className="mx-auto mb-3 h-10 w-10 text-navy-100/20" />
              <p className="text-sm text-navy-100/50">
                Nenhum cupom ainda. Crie o primeiro!
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-white/10 bg-white/5 text-xs uppercase tracking-wider text-navy-100/40">
                  <tr>
                    <th className="px-4 py-3 font-medium">Código</th>
                    <th className="px-4 py-3 font-medium">Desconto</th>
                    <th className="px-4 py-3 font-medium">Gasto mínimo</th>
                    <th className="px-4 py-3 font-medium">Uso</th>
                    <th className="px-4 py-3 font-medium">Validade</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {coupons.map((c) => {
                    const st = couponStatus(c);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setEditCoupon(c)}
                        className="cursor-pointer border-b border-white/5 transition-colors hover:bg-white/5"
                      >
                        <td className="px-4 py-3 font-medium text-white">
                          {c.code}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {c.discountPercentage}%
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {c.minSpend != null ? brl.format(c.minSpend) : "—"}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {c.usageCount}
                          {c.usageLimit != null ? `/${c.usageLimit}` : ""}
                        </td>
                        <td className="px-4 py-3 text-navy-100/60">
                          {c.validUntil
                            ? new Date(c.validUntil).toLocaleDateString("pt-BR")
                            : "Sem prazo"}
                        </td>
                        <td className={`px-4 py-3 font-medium ${st.cls}`}>
                          {st.label}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modais */}
      {newService && (
        <Modal title="Novo serviço" onClose={() => setNewService(false)}>
          <ServicoForm
            onCancel={() => setNewService(false)}
            onSuccess={() => {
              setNewService(false);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {editService && (
        <Modal title="Editar serviço" onClose={() => setEditService(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => deleteService(editService.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <ServicoForm
            initial={editService}
            onCancel={() => setEditService(null)}
            onSuccess={() => {
              setEditService(null);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {newCombo && (
        <Modal title="Novo combo" onClose={() => setNewCombo(false)}>
          <ComboForm
            services={serviceRefs}
            onCancel={() => setNewCombo(false)}
            onSuccess={() => {
              setNewCombo(false);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {editCombo && (
        <Modal title="Editar combo" onClose={() => setEditCombo(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => deleteCombo(editCombo.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <ComboForm
            initial={editCombo}
            services={serviceRefs}
            onCancel={() => setEditCombo(null)}
            onSuccess={() => {
              setEditCombo(null);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {newCoupon && (
        <Modal title="Novo cupom" onClose={() => setNewCoupon(false)}>
          <CouponForm
            onCancel={() => setNewCoupon(false)}
            onSuccess={() => {
              setNewCoupon(false);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {editCoupon && (
        <Modal title="Editar cupom" onClose={() => setEditCoupon(null)}>
          <div className="mb-3 flex justify-end">
            <button
              type="button"
              onClick={() => deleteCoupon(editCoupon.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir
            </button>
          </div>
          <CouponForm
            initial={editCoupon}
            onCancel={() => setEditCoupon(null)}
            onSuccess={() => {
              setEditCoupon(null);
              fetchAll();
            }}
          />
        </Modal>
      )}
      {newContract && (
        <Modal title="Novo contrato" onClose={() => setNewContract(false)}>
          <ContractForm
            onCancel={() => setNewContract(false)}
            onSuccess={(contract) => {
              setNewContract(false);
              router.push(`/dashboard/contratos/${contract.id}`);
            }}
          />
        </Modal>
      )}
      {comboIA && (
        <ComboIAModal
          serviceRefs={serviceRefs}
          onClose={() => setComboIA(false)}
          onCreated={fetchAll}
        />
      )}
    </PanelPage>
  );
}
