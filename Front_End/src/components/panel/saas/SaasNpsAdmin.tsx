"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import type { CommentRow, NpsReport } from "@backend/lib/saas-nps/report";

const BASE = "/api/painel/saas/pesquisas";

interface SurveyRow {
  id: string;
  productKey: string;
  kind: string;
  trigger: string;
  question: string;
  minDaysBetween: number;
  active: boolean;
}

const PRODUTOS = [
  { key: "", label: "Todos os produtos" },
  { key: "erp_juridico", label: "LegisPro" },
  { key: "leadforge_flow", label: "LeadForge Flow (histórico)" },
];
const PLANOS = [
  { key: "", label: "Todos os planos" },
  { key: "free", label: "Free" },
  { key: "plus", label: "Plus" },
  { key: "premium", label: "Premium" },
  { key: "desconhecido", label: "Desconhecido (resposta antiga)" },
];
const GATILHO: Record<string, string> = {
  QUARTERLY: "Trimestral",
  AFTER_ONBOARDING: "Depois do onboarding",
  AFTER_SUPPORT: "Depois do suporte",
};
const CATEGORIA = {
  promoter: { label: "Promotor", variant: "success" },
  passive: { label: "Neutro", variant: "default" },
  detractor: { label: "Detrator", variant: "warning" },
} as const;

const fieldCls =
  "h-11 w-full rounded-lg border border-input bg-background px-3 text-sm";

/** "-100 a 100" ou "sem dados": nunca um zero inventado. */
export function npsText(nps: number | null): string {
  return nps === null ? "Sem dados" : String(nps);
}

/**
 * Pesquisas NPS (Feature-054.2): evolução, distribuição, comentários e
 * exportação. O cálculo vem pronto do servidor; a tela só filtra e mostra. A
 * exportação sai sem identificar organização nem pessoa, a menos que se marque.
 */
export function SaasNpsAdmin() {
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [produto, setProduto] = useState("");
  const [plano, setPlano] = useState("");
  const [identificar, setIdentificar] = useState(false);
  const [report, setReport] = useState<NpsReport | null>(null);
  const [surveys, setSurveys] = useState<SurveyRow[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [erro, setErro] = useState<string | null>(null);

  const qs = useCallback(
    (extra: Record<string, string> = {}) => {
      const p = new URLSearchParams(extra);
      if (de) p.set("de", new Date(de).toISOString());
      if (ate) p.set("ate", new Date(`${ate}T23:59:59`).toISOString());
      if (produto) p.set("produto", produto);
      if (plano) p.set("plano", plano);
      return p.toString();
    },
    [de, ate, produto, plano],
  );

  const carregar = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([
        fetch(`${BASE}?${qs()}`),
        fetch(`${BASE}/comentarios?${qs()}`),
      ]);
      if (!r.ok || !c.ok) throw new Error("api");
      const rj = (await r.json()) as {
        report: NpsReport;
        surveys: SurveyRow[];
      };
      const cj = (await c.json()) as { items: CommentRow[]; total: number };
      setReport(rj.report);
      setSurveys(rj.surveys);
      setComments(cj.items);
      setTotal(cj.total);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar as pesquisas.");
    }
  }, [qs]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const maisComentarios = async () => {
    const page = Math.floor(comments.length / 20) + 1;
    const res = await fetch(
      `${BASE}/comentarios?${qs({ pagina: String(page) })}`,
    );
    if (!res.ok) return setErro("Não foi possível carregar mais comentários.");
    const j = (await res.json()) as { items: CommentRow[] };
    setComments((cur) => [...cur, ...j.items]);
  };

  const salvar = async (id: string, patch: Partial<SurveyRow>) => {
    const res = await fetch(`${BASE}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return setErro("Não foi possível salvar a pesquisa.");
    await carregar();
  };

  const exportUrl = (formato: "csv" | "xlsx") =>
    `${BASE}/exportar?${qs({ formato, ...(identificar ? { identificar: "1" } : {}) })}`;

  return (
    <section aria-labelledby="nps-titulo" className="space-y-6">
      <div>
        <h2 id="nps-titulo" className="text-lg font-semibold">
          Pesquisas de satisfação (NPS)
        </h2>
        <p className="text-sm text-navy-100/70">
          Promotores (9–10) menos detratores (0–6), de -100 a 100. O filtro de
          plano usa o plano da época da resposta. Nenhuma nota gera recompensa.
        </p>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="nps-de">De</Label>
          <Input
            id="nps-de"
            type="date"
            value={de}
            onChange={(e) => setDe(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="nps-ate">Até</Label>
          <Input
            id="nps-ate"
            type="date"
            value={ate}
            onChange={(e) => setAte(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="nps-produto">Produto</Label>
          <select
            id="nps-produto"
            className={fieldCls}
            value={produto}
            onChange={(e) => setProduto(e.target.value)}
          >
            {PRODUTOS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="nps-plano">Plano</Label>
          <select
            id="nps-plano"
            className={fieldCls}
            value={plano}
            onChange={(e) => setPlano(e.target.value)}
          >
            {PLANOS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!report && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}

      {report && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Card>
              <CardContent>
                <p className="text-sm text-navy-100/70">NPS</p>
                <p className="text-3xl font-semibold">{npsText(report.nps)}</p>
                <p className="text-xs text-navy-100/60">
                  {report.total} resposta(s)
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <p className="text-sm text-navy-100/70">Promotores</p>
                <p className="text-2xl font-semibold">{report.promoters}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <p className="text-sm text-navy-100/70">Neutros</p>
                <p className="text-2xl font-semibold">{report.passives}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <p className="text-sm text-navy-100/70">Detratores</p>
                <p className="text-2xl font-semibold">{report.detractors}</p>
              </CardContent>
            </Card>
          </div>
          {report.truncated && (
            <p role="status" className="text-sm text-orange-200">
              O período tem muitas respostas; os números consideram só as
              primeiras. Reduza o período.
            </p>
          )}

          {report.monthly.length === 0 ? (
            <p role="status" className="text-sm text-navy-100/70">
              Nenhuma resposta neste filtro.
            </p>
          ) : (
            <Card>
              <CardContent>
                <table className="w-full text-sm">
                  <caption className="sr-only">Evolução mensal do NPS</caption>
                  <thead>
                    <tr className="text-left text-navy-100/70">
                      <th scope="col" className="py-2 font-medium">
                        Mês
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Respostas
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        NPS
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {report.monthly.map((m) => (
                      <tr key={m.month}>
                        <th scope="row" className="py-2 text-left font-normal">
                          {m.month}
                        </th>
                        <td className="py-2 text-right">{m.total}</td>
                        <td className="py-2 text-right">{npsText(m.nps)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </>
      )}

      <div className="space-y-2">
        <h3 className="font-medium">Exportar</h3>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={identificar}
            onChange={(e) => setIdentificar(e.target.checked)}
          />
          Incluir organização e pessoa (sem marcar, a planilha sai anônima)
        </label>
        <div className="flex gap-2">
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
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Comentários ({total})</h3>
        {comments.length === 0 ? (
          <p role="status" className="text-sm text-navy-100/70">
            Nenhum comentário neste filtro.
          </p>
        ) : (
          <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
            {comments.map((c) => (
              <li key={c.id} className="space-y-1 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={CATEGORIA[c.category].variant}>
                    {CATEGORIA[c.category].label} · {c.score}
                  </Badge>
                  <span className="text-navy-100/70">
                    {c.organizationName} ·{" "}
                    {new Date(c.createdAt).toLocaleDateString("pt-BR")} ·{" "}
                    {c.packageCode ?? "plano desconhecido"}
                  </span>
                </div>
                <p className="break-words text-sm">{c.comment}</p>
              </li>
            ))}
          </ul>
        )}
        {comments.length < total && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void maisComentarios()}
          >
            Carregar mais
          </Button>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Pesquisas configuradas</h3>
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {surveys.map((s) => (
            <li key={s.id} className="space-y-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">
                  {PRODUTOS.find((p) => p.key === s.productKey)?.label ??
                    s.productKey}{" "}
                  · {s.kind} · {GATILHO[s.trigger] ?? s.trigger}
                </span>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={s.active}
                    onChange={(e) =>
                      void salvar(s.id, { active: e.target.checked })
                    }
                  />
                  Ativa
                </label>
              </div>
              <p className="text-sm text-navy-100/80">{s.question}</p>
              <p className="text-xs text-navy-100/60">
                No mínimo {s.minDaysBetween} dias entre pesquisas para a mesma
                pessoa (e nunca menos de 30 entre quaisquer pesquisas).
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
