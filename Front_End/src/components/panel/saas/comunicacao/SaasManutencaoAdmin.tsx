"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import type {
  AdminMaintenanceDTO,
  MaintenanceState,
  MaintenanceTarget,
} from "@backend/lib/saas-announcements/types";
import { formatSaoPaulo, fromSaoPauloInput, toSaoPauloInput } from "../dates";

const URL_BASE = "/api/painel/saas/anuncios/manutencao";

const DESTINOS: { key: MaintenanceTarget; label: string }[] = [
  { key: "erp_juridico", label: "LegisPro" },
  { key: "ALL", label: "Todos os sistemas compatíveis" },
];
const DESTINO_LABEL: Record<MaintenanceTarget, string> = {
  erp_juridico: "LegisPro",
  ALL: "Todos os compatíveis",
};

const STATE_LABEL: Record<MaintenanceState, string> = {
  ACTIVE: "Ativo",
  SCHEDULED: "Agendado",
  EXPIRED: "Expirado",
  INACTIVE: "Desativado",
};
const STATE_VARIANT = {
  ACTIVE: "success",
  SCHEDULED: "warning",
  EXPIRED: "default",
  INACTIVE: "default",
} as const;

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

interface Form {
  id: string | null;
  active: boolean;
  target: MaintenanceTarget;
  title: string;
  body: string;
  maintenanceStartsAt: string;
  maintenanceEndsAt: string;
  showPopup: boolean;
  expiresAt: string;
}

const VAZIO: Form = {
  id: null,
  active: true,
  target: "erp_juridico",
  title: "",
  body: "",
  maintenanceStartsAt: "",
  maintenanceEndsAt: "",
  showPopup: true,
  expiresAt: "",
};

function doItem(m: AdminMaintenanceDTO): Form {
  return {
    id: m.id,
    active: m.active,
    target: m.target,
    title: m.title,
    body: m.body,
    maintenanceStartsAt: toSaoPauloInput(m.maintenanceStartsAt),
    maintenanceEndsAt: toSaoPauloInput(m.maintenanceEndsAt),
    showPopup: m.showPopup,
    expiresAt: toSaoPauloInput(m.expiresAt),
  };
}

async function enviar(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;
    throw new Error(j?.message ?? j?.error ?? "Não foi possível concluir.");
  }
}

function Numero({ label, valor }: { label: string; valor: number | null }) {
  return (
    <div className="rounded-lg border border-white/10 px-3 py-2">
      <dt className="text-xs text-navy-100/70">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">
        {valor === null ? "—" : valor}
      </dd>
    </div>
  );
}

/**
 * Manutenção programada (Feature-064): aviso só informativo ao cliente. Não
 * coloca o sistema em manutenção nem bloqueia acesso. Ativar e salvar entrega
 * pela ponte em até 5 minutos, sem `.env`, reinício ou deploy. Reativar usa o
 * mesmo aviso (quem já confirmou não vê de novo); "Nova manutenção" cria
 * outro. Horários sempre de Brasília.
 */
export function SaasManutencaoAdmin() {
  const [itens, setItens] = useState<AdminMaintenanceDTO[] | null>(null);
  const [numeros, setNumeros] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState<Form>(VAZIO);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(URL_BASE);
      if (!res.ok) throw new Error("api");
      const body = (await res.json()) as {
        items: AdminMaintenanceDTO[];
        reachAvailable: boolean;
      };
      setItens(body.items);
      setNumeros(body.reachAvailable);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar os avisos de manutenção.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (fn: () => Promise<void>, ok: string) => {
    setOcupado(true);
    setAviso(null);
    try {
      await fn();
      setErro(null);
      setAviso(ok);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setOcupado(false);
    }
  };

  const salvar = () =>
    executar(
      async () => {
        const corpo = {
          active: form.active,
          target: form.target,
          title: form.title,
          body: form.body,
          maintenanceStartsAt: fromSaoPauloInput(form.maintenanceStartsAt),
          maintenanceEndsAt: form.maintenanceEndsAt
            ? fromSaoPauloInput(form.maintenanceEndsAt)
            : null,
          showPopup: form.showPopup,
          expiresAt: fromSaoPauloInput(form.expiresAt),
        };
        if (form.id) {
          await enviar(`${URL_BASE}/${form.id}`, "PATCH", corpo);
        } else {
          await enviar(URL_BASE, "POST", corpo);
        }
        setForm(VAZIO);
      },
      form.active
        ? "Salvo e ativo. O aviso chega ao cliente em até 5 minutos."
        : "Salvo desativado. Nada é exibido até ativar.",
    );

  const alternar = (m: AdminMaintenanceDTO) =>
    executar(
      () => enviar(`${URL_BASE}/${m.id}/ativo`, "POST", { active: !m.active }),
      m.active
        ? "Desativado. Para de aparecer em até 5 minutos; o histórico fica."
        : "Ativado. Quem já confirmou este aviso não o vê de novo.",
    );

  const pronto =
    form.title.trim().length > 0 &&
    form.body.trim().length > 0 &&
    Boolean(fromSaoPauloInput(form.maintenanceStartsAt)) &&
    Boolean(fromSaoPauloInput(form.expiresAt)) &&
    !ocupado;

  return (
    <section aria-labelledby="man-titulo" className="space-y-6">
      <div>
        <h2 id="man-titulo" className="text-lg font-semibold">
          Manutenção programada
        </h2>
        <p className="text-sm text-navy-100/70">
          Aviso informativo ao cliente: não coloca o sistema em manutenção nem
          bloqueia o acesso. Cada usuário vê o pop-up uma vez e o aviso fica no
          histórico da central dele. Nada é enviado por e-mail ou WhatsApp.
          Horários de Brasília.
        </p>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {aviso && (
        <p role="status" className="text-sm text-emerald-300">
          {aviso}
        </p>
      )}

      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">
              {form.id ? "Editar aviso" : "Nova manutenção"}
            </h3>
            {form.id && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={ocupado}
                onClick={() => setForm(VAZIO)}
              >
                Nova manutenção
              </Button>
            )}
          </div>

          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              role="switch"
              aria-checked={form.active}
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="h-5 w-5"
            />
            <span>
              <span className="font-medium">
                {form.active ? "Ativo (true)" : "Desativado (false)"}
              </span>{" "}
              <span className="text-navy-100/70">
                — ativo e salvo, o aviso é distribuído automaticamente.
              </span>
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="man-destino">Sistema de destino</Label>
              <select
                id="man-destino"
                className={fieldCls}
                value={form.target}
                onChange={(e) =>
                  setForm({
                    ...form,
                    target: e.target.value as MaintenanceTarget,
                  })
                }
              >
                {DESTINOS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                checked={form.showPopup}
                onChange={(e) =>
                  setForm({ ...form, showPopup: e.target.checked })
                }
              />
              Exibir pop-up (desmarcado = só no histórico)
            </label>
          </div>

          <div className="space-y-1">
            <Label htmlFor="man-titulo-campo">Título (até 80)</Label>
            <Input
              id="man-titulo-campo"
              maxLength={80}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="man-mensagem">Mensagem (até 500)</Label>
            <textarea
              id="man-mensagem"
              className={fieldCls}
              rows={3}
              maxLength={500}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="man-inicio">Data e horário da manutenção</Label>
              <input
                id="man-inicio"
                type="datetime-local"
                className={fieldCls}
                value={form.maintenanceStartsAt}
                onChange={(e) =>
                  setForm({ ...form, maintenanceStartsAt: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="man-fim">Previsão de encerramento</Label>
              <input
                id="man-fim"
                type="datetime-local"
                className={fieldCls}
                value={form.maintenanceEndsAt}
                onChange={(e) =>
                  setForm({
                    ...form,
                    maintenanceEndsAt: e.target.value,
                    // Sugestão: expirar quando a manutenção termina.
                    expiresAt: form.expiresAt || e.target.value,
                  })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="man-expira">Expiração automática</Label>
              <input
                id="man-expira"
                type="datetime-local"
                className={fieldCls}
                value={form.expiresAt}
                onChange={(e) =>
                  setForm({ ...form, expiresAt: e.target.value })
                }
              />
            </div>
          </div>
          <p className="text-xs text-navy-100/60">
            Horários de Brasília (America/Sao_Paulo). Depois da expiração o
            aviso para de aparecer sozinho e fica 30 dias no histórico do
            cliente.
          </p>

          <Button
            type="button"
            disabled={!pronto}
            onClick={() => void salvar()}
          >
            {form.id ? "Salvar alterações" : "Salvar"}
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
          Nenhum aviso de manutenção ainda.
        </p>
      )}
      {itens && itens.length > 0 && (
        <>
          {!numeros && (
            <p role="status" className="text-sm text-orange-200">
              Números de leitura indisponíveis agora (o LegisPro não respondeu).
              Os avisos continuam funcionando.
            </p>
          )}
          <ul className="space-y-3">
            {itens.map((m) => (
              <li
                key={m.id}
                className="space-y-3 rounded-lg border border-white/10 px-4 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{m.title}</span>
                    <Badge variant={STATE_VARIANT[m.state]}>
                      {STATE_LABEL[m.state]}
                    </Badge>
                    <Badge variant="info">{DESTINO_LABEL[m.target]}</Badge>
                    {!m.showPopup && (
                      <Badge variant="default">Sem pop-up</Badge>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() => setForm(doItem(m))}
                    >
                      Editar
                    </Button>
                    {m.state !== "EXPIRED" && (
                      <Button
                        type="button"
                        size="sm"
                        variant={m.active ? "outline" : "primary"}
                        disabled={ocupado}
                        onClick={() => void alternar(m)}
                      >
                        {m.active ? "Desativar" : "Ativar"}
                      </Button>
                    )}
                  </div>
                </div>
                <p className="whitespace-pre-line text-sm text-navy-100/80">
                  {m.body}
                </p>
                <p className="text-xs text-navy-100/60">
                  Manutenção: {formatSaoPaulo(m.maintenanceStartsAt)}
                  {m.maintenanceEndsAt
                    ? ` até ${formatSaoPaulo(m.maintenanceEndsAt)}`
                    : " (sem previsão de fim)"}
                </p>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <Numero
                    label="Usuários alcançados"
                    valor={m.reach?.reached ?? null}
                  />
                  <Numero
                    label="Confirmações"
                    valor={m.reach?.acknowledged ?? null}
                  />
                  <Numero label="Pendentes" valor={m.reach?.pending ?? null} />
                  <div className="rounded-lg border border-white/10 px-3 py-2">
                    <dt className="text-xs text-navy-100/70">Publicado em</dt>
                    <dd className="text-sm">
                      {m.publishedAt
                        ? formatSaoPaulo(m.publishedAt)
                        : "Não publicado"}
                    </dd>
                  </div>
                  <div className="rounded-lg border border-white/10 px-3 py-2">
                    <dt className="text-xs text-navy-100/70">Expira em</dt>
                    <dd className="text-sm">{formatSaoPaulo(m.expiresAt)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
