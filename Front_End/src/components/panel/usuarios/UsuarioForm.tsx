"use client";

import { useEffect, useState } from "react";
import {
  Bot,
  Mail,
  MessageCircle,
  Plus,
  Shield,
  ShieldOff,
  User as UserIcon,
  X,
} from "lucide-react";
import { SPACE_OPTIONS, type SpaceId } from "@backend/lib/spaces/config";
import {
  ROLES,
  ROLE_LABELS,
  USER_KIND_LABELS,
  type Role,
  type UserDTO,
  type UserKind,
} from "@backend/lib/usuarios/types";
import {
  USER_EMAIL_NOTIFICATION_OPTIONS,
  type UserEmailNotificationKey,
} from "@backend/lib/notificacoes/email-permissions";
import {
  VINCULO_TIPOS,
  VINCULO_TIPO_LABELS,
  DEPARTAMENTOS,
  DEPARTAMENTO_LABELS,
  type VinculoTipo,
  type Departamento,
  type UserSpaceRoleDTO,
} from "@backend/lib/vinculos/types";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { AgentApiKeysPanel } from "./AgentApiKeysPanel";
import { FinanceAccessPanel } from "./FinanceAccessPanel";
import { formatCurrencyValue } from "@backend/lib/currency";

interface VinculoRow {
  space: SpaceId;
  tipo: VinculoTipo;
  cargo: string;
  departamentos: string[];
  salary: string;
  profitSharePercent: string;
  dueDay: string;
}

function parseMasked(value: string): number | undefined {
  const n = Number(String(value).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && value.trim() !== "" ? n : undefined;
}

interface Props {
  initial?: UserDTO;
  onCancel: () => void;
  onSuccess: (user: UserDTO) => void;
  /** Chamado após uma alteração que não fecha o modal (ex.: desativar 2FA) — atualiza a lista por trás. */
  onUserChanged?: () => void;
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

export function UsuarioForm({
  initial,
  onCancel,
  onSuccess,
  onUserChanged,
}: Props) {
  const isEdit = Boolean(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(initial?.role ?? "colaborador");
  // Definido na criação e nunca trocado depois (o servidor não aceita).
  const [kind, setKind] = useState<UserKind>(initial?.kind ?? "HUMAN");
  const isAi = kind === "AI";
  const [spaces, setSpaces] = useState<SpaceId[]>(initial?.spaces ?? []);
  const [whatsappSpaces, setWhatsappSpaces] = useState<SpaceId[]>(
    initial?.whatsappSpaces ?? [],
  );
  const [emailNotifications, setEmailNotifications] = useState<
    UserEmailNotificationKey[]
  >(initial?.emailNotifications ?? []);
  const [active, setActive] = useState(initial?.active ?? true);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(
    initial?.twoFactorEnabled ?? false,
  );
  const [disabling2fa, setDisabling2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [vinculos, setVinculos] = useState<VinculoRow[]>([]);

  useEffect(() => {
    if (!initial) return;
    fetch(`/api/painel/usuarios/${initial.id}/vinculos`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { roles?: UserSpaceRoleDTO[] } | null) => {
        if (!j?.roles) return;
        setVinculos(
          j.roles.map((r) => ({
            space: r.space,
            tipo: r.tipo,
            cargo: r.cargo ?? "",
            departamentos: r.departamentos ?? [],
            salary: r.salary != null ? formatCurrencyValue(r.salary) : "",
            profitSharePercent:
              r.profitSharePercent != null ? String(r.profitSharePercent) : "",
            dueDay: r.dueDay != null ? String(r.dueDay) : "",
          })),
        );
      })
      .catch(() => {});
    // Roda só uma vez, ao montar (mesmo padrão já usado no fetch de
    // clientes/negócios em PropostaForm.tsx).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usedSpaces = new Set(vinculos.map((v) => v.space));
  const canAddVinculo = SPACE_OPTIONS.some((o) => !usedSpaces.has(o.id));

  const addVinculo = () => {
    const next = SPACE_OPTIONS.find((o) => !usedSpaces.has(o.id));
    if (!next) return;
    setVinculos((prev) => [
      ...prev,
      {
        space: next.id,
        tipo: "CLT",
        cargo: "",
        departamentos: [],
        salary: "",
        profitSharePercent: "",
        dueDay: "",
      },
    ]);
  };

  const updateVinculo = (index: number, patch: Partial<VinculoRow>) =>
    setVinculos((prev) =>
      prev.map((v, i) => (i === index ? { ...v, ...patch } : v)),
    );

  const removeVinculo = (index: number) =>
    setVinculos((prev) => prev.filter((_, i) => i !== index));

  const disable2fa = async () => {
    if (!initial) return;
    if (
      !confirm(
        `Desativar a verificação em duas etapas de "${initial.name}"? Na próxima vez, o login pedirá só a senha.`,
      )
    )
      return;
    setDisabling2fa(true);
    try {
      const res = await fetch(
        `/api/painel/usuarios/${initial.id}/2fa/disable`,
        { method: "POST" },
      );
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        alert(j?.error || "Não foi possível desativar o 2FA.");
        return;
      }
      setTwoFactorEnabled(false);
      onUserChanged?.();
    } finally {
      setDisabling2fa(false);
    }
  };

  const toggleSpace = (id: SpaceId) =>
    setSpaces((prev) => {
      const next = prev.includes(id)
        ? prev.filter((s) => s !== id)
        : [...prev, id];
      // Tirar o espaço geral também tira o WhatsApp liberado dele.
      if (!next.includes(id)) {
        setWhatsappSpaces((wa) => wa.filter((s) => s !== id));
      }
      return next;
    });

  const toggleWhatsapp = (id: SpaceId) =>
    setWhatsappSpaces((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );

  const toggleEmailNotification = (key: UserEmailNotificationKey) =>
    setEmailNotifications((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (role === "colaborador" && spaces.length === 0) {
      setError("Selecione ao menos um espaço para o colaborador.");
      return;
    }

    const payload: Record<string, unknown> = {
      name,
      email,
      ...(isEdit ? {} : { kind }),
      role,
      spaces: role === "admin" ? [] : spaces,
      whatsappSpaces: role === "admin" ? [] : whatsappSpaces,
      // IA nunca recebe notificação — o servidor recusa de qualquer forma.
      emailNotifications: isAi ? [] : emailNotifications,
      active,
      vinculos: (isAi ? [] : vinculos).map((v) => ({
        space: v.space,
        tipo: v.tipo,
        cargo: v.cargo.trim() || undefined,
        departamentos: v.departamentos,
        salary: v.tipo === "SOCIO" ? undefined : parseMasked(v.salary),
        profitSharePercent:
          v.tipo === "SOCIO"
            ? (parseMasked(v.profitSharePercent) ?? undefined)
            : undefined,
        dueDay: v.dueDay.trim() ? Number(v.dueDay) : undefined,
      })),
    };
    // Senha: obrigatória ao criar; no editar só envia se preenchida. IA não
    // tem senha.
    if (!isAi && (!isEdit || password.trim())) payload.password = password;

    setSaving(true);
    try {
      const res = await fetch(
        isEdit ? `/api/painel/usuarios/${initial!.id}` : "/api/painel/usuarios",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao salvar usuário");
      onSuccess(json.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {/* Tipo de usuário — só na criação; depois fica fixo. */}
      <div>
        <label className={labelCls}>Tipo de usuário</label>
        {isEdit ? (
          <p className="inline-flex items-center gap-1.5 text-sm text-white">
            {isAi ? (
              <Bot className="h-4 w-4 text-cyan-300" />
            ) : (
              <UserIcon className="h-4 w-4 text-navy-100/60" />
            )}
            {USER_KIND_LABELS[kind]}
            <span className="text-[11px] text-navy-100/40">
              (definido na criação)
            </span>
          </p>
        ) : (
          <div className="flex gap-2">
            {(["HUMAN", "AI"] as const).map((k) => {
              const Icon = k === "AI" ? Bot : UserIcon;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setKind(k);
                    if (k === "AI") setRole("colaborador");
                  }}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                    kind === k
                      ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                      : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {USER_KIND_LABELS[k]}
                </button>
              );
            })}
          </div>
        )}
        {isAi && (
          <p className="mt-1 text-[11px] text-navy-100/40">
            Agente de IA: não entra pela tela de login e nunca é administrador.
            Nas tarefas dele só o cronômetro de IA é liberado.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="u-name">
            Nome *
          </label>
          <input
            id="u-name"
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome do colaborador"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="u-email">
            E-mail *
          </label>
          <input
            id="u-email"
            type="email"
            className={inputCls}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@empresa.com"
          />
        </div>
      </div>

      {isAi ? (
        initial ? (
          <AgentApiKeysPanel userId={initial.id} />
        ) : (
          <p className="rounded-lg border border-cyan-400/20 bg-cyan-500/5 p-3 text-xs text-navy-100/70">
            Sem senha: o acesso do agente ao sistema é por chave de API. Salve o
            agente e, ao editá-lo, gere a chave aqui.
          </p>
        )
      ) : (
        <div>
          <label className={labelCls} htmlFor="u-pass">
            Senha {isEdit ? "(deixe em branco para manter)" : "*"}
          </label>
          <PasswordInput
            id="u-pass"
            className={inputCls}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isEdit ? "••••••••" : "Mínimo 8 caracteres"}
            autoComplete="new-password"
          />
        </div>
      )}

      {/* Verificação em duas etapas (só ao editar, e só se estiver ativa) */}
      {isEdit && twoFactorEnabled && !isAi && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <div>
            <p className="text-sm font-medium text-white">
              Verificação em duas etapas
            </p>
            <p className="text-xs text-navy-100/40">
              Ativa — o login pede um código do autenticador.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void disable2fa()}
            disabled={disabling2fa}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/30 px-3 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/10 disabled:opacity-50"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            {disabling2fa ? "Desativando…" : "Desativar 2FA"}
          </button>
        </div>
      )}

      {/* Nível de acesso */}
      <div>
        <label className={labelCls}>Nível de acesso</label>
        <div className="flex gap-2">
          {ROLES.filter((r) => !isAi || r === "colaborador").map((r) => {
            const activeRole = role === r;
            const Icon = r === "admin" ? Shield : UserIcon;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  activeRole
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                    : "border-white/10 text-navy-100/60 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                {ROLE_LABELS[r]}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-navy-100/40">
          {role === "admin"
            ? "Gerencia usuários e acessa todos os espaços."
            : "Acessa apenas os espaços selecionados abaixo."}
        </p>
      </div>

      {/* Espaços (só colaborador) */}
      {role === "colaborador" && (
        <div>
          <label className={labelCls}>Espaços liberados</label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SPACE_OPTIONS.map((o) => {
              const checked = spaces.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => toggleSpace(o.id)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                    checked
                      ? "border-emerald-400/40 bg-emerald-500/10"
                      : "border-white/10 hover:bg-white/5"
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded bg-gradient-to-br ${o.accent.badge} text-xs font-black text-white`}
                  >
                    {o.initial}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-white">
                    {o.name}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    readOnly
                    className="h-4 w-4 accent-emerald-500"
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* WhatsApp liberado (só colaborador, e só dentro dos espaços já selecionados) */}
      {role === "colaborador" && (
        <div>
          <label className={labelCls}>WhatsApp liberado</label>
          {spaces.length === 0 ? (
            <p className="text-xs text-navy-100/30">
              Selecione ao menos um espaço acima para liberar o WhatsApp dele.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {SPACE_OPTIONS.filter((o) => spaces.includes(o.id)).map((o) => {
                const checked = whatsappSpaces.includes(o.id);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => toggleWhatsapp(o.id)}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                      checked
                        ? "border-emerald-400/40 bg-emerald-500/10"
                        : "border-white/10 hover:bg-white/5"
                    }`}
                  >
                    <MessageCircle className="h-4 w-4 shrink-0 text-navy-100/50" />
                    <span className="min-w-0 flex-1 truncate text-xs text-white">
                      {o.name}
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      readOnly
                      className="h-4 w-4 accent-emerald-500"
                    />
                  </button>
                );
              })}
            </div>
          )}
          <p className="mt-1 text-[11px] text-navy-100/40">
            Controla só o atendimento via WhatsApp — separado do acesso geral ao
            espaço.
          </p>
        </div>
      )}

      {/* Notificações por e-mail — permissão por usuário, uma a uma. Só
          lembretes automáticos enviados à pessoa; e-mail de chamado segue
          a configuração de Tickets. Agente de IA nunca recebe. */}
      <div>
        <label className={labelCls}>Notificações por e-mail</label>
        {isAi ? (
          <p className="text-xs text-navy-100/40">
            Usuário de IA não recebe notificações.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {USER_EMAIL_NOTIFICATION_OPTIONS.map((o) => {
                const checked = emailNotifications.includes(o.key);
                return (
                  <button
                    key={o.key}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    aria-label={o.label}
                    onClick={() => toggleEmailNotification(o.key)}
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                      checked
                        ? "border-emerald-400/40 bg-emerald-500/10"
                        : "border-white/10 hover:bg-white/5"
                    }`}
                  >
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-navy-100/50" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs text-white">
                        {o.label}
                      </span>
                      <span className="block text-[11px] leading-4 text-navy-100/40">
                        {o.description}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      readOnly
                      tabIndex={-1}
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 accent-emerald-500"
                    />
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-navy-100/40">
              O usuário só recebe por e-mail o que estiver marcado aqui. E-mails
              de chamado seguem a configuração de Tickets.
            </p>
          </>
        )}
      </div>

      {/* Financeiro delegado (salários/pró-labore/lucro, escopo da chave do
          agente). Só na edição: concede sobre o cadastro já salvo. */}
      {initial && (
        <FinanceAccessPanel
          userId={initial.id}
          isAdmin={!isAi && initial.role === "admin"}
        />
      )}

      {/* Vínculos profissionais — independente do controle de acesso acima
          (um admin não preenche `spaces`, mas ainda pode ter vínculos).
          Agente de IA não tem vínculo trabalhista. */}
      {!isAi && (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className={labelCls}>Vínculos profissionais</label>
            <button
              type="button"
              onClick={addVinculo}
              disabled={!canAddVinculo}
              className="inline-flex items-center gap-1 text-xs font-medium text-orange-300 transition-colors hover:text-orange-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Adicionar vínculo
            </button>
          </div>
          {vinculos.length === 0 ? (
            <p className="text-xs text-navy-100/30">
              Sem vínculo cadastrado. Sócio recebe percentual do lucro; CLT/
              Terceiro recebe salário fixo lançado no Financeiro.
            </p>
          ) : (
            <div className="space-y-3">
              {vinculos.map((v, i) => {
                const spaceOptions = SPACE_OPTIONS.filter(
                  (o) => o.id === v.space || !usedSpaces.has(o.id),
                );
                return (
                  <div
                    key={i}
                    className="rounded-lg border border-white/10 bg-navy-950/40 p-3"
                  >
                    <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select
                        className={inputCls}
                        value={v.space}
                        onChange={(e) =>
                          updateVinculo(i, { space: e.target.value as SpaceId })
                        }
                      >
                        {spaceOptions.map((o) => (
                          <option
                            key={o.id}
                            value={o.id}
                            className="bg-navy-950"
                          >
                            {o.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className={inputCls}
                        value={v.tipo}
                        onChange={(e) =>
                          updateVinculo(i, {
                            tipo: e.target.value as VinculoTipo,
                          })
                        }
                      >
                        {VINCULO_TIPOS.map((t) => (
                          <option key={t} value={t} className="bg-navy-950">
                            {VINCULO_TIPO_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      <input
                        className={inputCls}
                        placeholder="Cargo (ex.: Sócio, Analista de Sistemas)"
                        value={v.cargo}
                        onChange={(e) =>
                          updateVinculo(i, { cargo: e.target.value })
                        }
                      />
                    </div>
                    {/* Departamentos / Responsabilidades */}
                    <div className="mb-2">
                      <label className="mb-1 block text-[11px] text-navy-100/40">
                        Responsabilidades
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {DEPARTAMENTOS.map((dep) => {
                          const active = v.departamentos.includes(dep);
                          return (
                            <button
                              key={dep}
                              type="button"
                              onClick={() =>
                                updateVinculo(i, {
                                  departamentos: active
                                    ? v.departamentos.filter(
                                        (d: string) => d !== dep,
                                      )
                                    : [...v.departamentos, dep],
                                })
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                active
                                  ? "border-orange-400/40 bg-orange-500/15 text-orange-200"
                                  : "border-white/10 text-navy-100/50 hover:bg-white/5 hover:text-white"
                              }`}
                            >
                              {DEPARTAMENTO_LABELS[dep as Departamento]}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex items-end gap-2">
                      {v.tipo === "SOCIO" ? (
                        <div className="flex-1">
                          <label className="mb-1 block text-[11px] text-navy-100/40">
                            % do lucro
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.01"
                            className={inputCls}
                            placeholder="0"
                            value={v.profitSharePercent}
                            onChange={(e) =>
                              updateVinculo(i, {
                                profitSharePercent: e.target.value,
                              })
                            }
                          />
                        </div>
                      ) : (
                        <>
                          <div className="flex-1">
                            <label className="mb-1 block text-[11px] text-navy-100/40">
                              Salário (R$)
                            </label>
                            <CurrencyInput
                              value={v.salary}
                              onChange={(masked) =>
                                updateVinculo(i, { salary: masked })
                              }
                            />
                          </div>
                          <div className="w-28">
                            <label className="mb-1 block text-[11px] text-navy-100/40">
                              Dia venc.
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={31}
                              className={inputCls}
                              placeholder="5"
                              value={v.dueDay}
                              onChange={(e) =>
                                updateVinculo(i, { dueDay: e.target.value })
                              }
                            />
                          </div>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => removeVinculo(i)}
                        aria-label="Remover vínculo"
                        className="rounded-lg border border-red-500/30 p-2 text-red-300 transition-colors hover:bg-red-500/10"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="h-4 w-4 accent-orange-500"
        />
        Acesso ativo (pode fazer login)
      </label>

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {saving ? "Salvando..." : isEdit ? "Salvar" : "Criar usuário"}
        </button>
      </div>
    </form>
  );
}
