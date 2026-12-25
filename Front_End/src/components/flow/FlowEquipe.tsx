"use client";

/**
 * Equipe do cliente SaaS (Feature-017.6). O titular vê e gerencia os membros
 * (criar conta, ligar e desligar); o membro comum só vê os nomes. Convite não
 * existe neste ciclo (D39): o titular cria a conta direto. O assento ocupado
 * vem do servidor.
 */

import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import type { MemberInviteDTO } from "@backend/lib/saas-team/invite";
import type { TenantMemberDTO } from "@backend/lib/usuarios/team";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { ErrorBlock, LimitMeter, LoadingBlock } from "./FlowStates";

const VAZIO = { name: "", email: "", password: "" };
const campoMembro =
  "h-10 w-full rounded-md border border-border bg-background px-3 text-sm";

export function FlowEquipe() {
  const conta = useFlowResource<{ account: FlowAccountDTO }>("/api/flow/conta");

  if (conta.value.state === "loading") return <LoadingBlock />;
  if (conta.value.state === "error") {
    return <ErrorBlock error={conta.value.error} onRetry={conta.reload} />;
  }
  const { account } = conta.value.data;
  const assentos = account.modules
    .find((m) => m.key === "flow.crm")
    ?.limits.find((l) => l.metric === "users");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Equipe</h1>
        {assentos && (
          <div className="mt-3 max-w-md">
            <LimitMeter {...assentos} />
          </div>
        )}
      </div>
      {account.canManageTeam ? (
        <Titular onChange={conta.reload} isOwner={account.isOwner} />
      ) : (
        <Membro />
      )}
    </div>
  );
}

function Membro() {
  const lista = useFlowResource<{ team: { id: string; name: string }[] }>(
    "/api/painel/equipe",
  );
  if (lista.value.state === "loading") return <LoadingBlock />;
  if (lista.value.state === "error") {
    return <ErrorBlock error={lista.value.error} onRetry={lista.reload} />;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Só o titular ou um administrador gerencia a equipe.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {lista.value.data.team.map((m) => (
          <li key={m.id} className="px-4 py-3">
            {m.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Titular({
  onChange,
  isOwner,
}: {
  onChange: () => void;
  isOwner: boolean;
}) {
  const lista = useFlowResource<{ members: TenantMemberDTO[] }>(
    "/api/painel/equipe/membros",
  );
  const [form, setForm] = useState(VAZIO);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const convites = useFlowResource<{ invites: MemberInviteDTO[] }>(
    "/api/painel/equipe/convites",
  );
  const [convite, setConvite] = useState({ email: "", role: "member" });
  const [aviso, setAviso] = useState<string | null>(null);

  const convidar = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setErro(null);
    setAviso(null);
    const r = await flowFetch(
      "/api/painel/equipe/convites",
      jsonInit("POST", convite),
    );
    setOcupado(false);
    if (!r.ok) {
      setErro(r.error);
      return;
    }
    setConvite({ email: "", role: "member" });
    setAviso(
      (r.data as { emailSent?: boolean }).emailSent
        ? "Convite enviado por e-mail."
        : "Convite criado, mas o e-mail não saiu. Revogue e convide de novo.",
    );
    await convites.reload();
  };

  const revogar = async (id: string) => {
    setErro(null);
    const r = await flowFetch(`/api/painel/equipe/convites/${id}`, {
      method: "DELETE",
    });
    if (!r.ok) setErro(r.error);
    else await convites.reload();
  };

  const depois = async () => {
    await lista.reload();
    onChange();
  };

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setErro(null);
    const r = await flowFetch(
      "/api/painel/equipe/membros",
      jsonInit("POST", form),
    );
    setOcupado(false);
    if (!r.ok) {
      setErro(r.error);
      return;
    }
    setForm(VAZIO);
    await depois();
  };

  const alternar = async (m: TenantMemberDTO) => {
    setErro(null);
    const r = await flowFetch(
      `/api/painel/equipe/membros/${m.id}`,
      jsonInit("PATCH", { active: !m.active }),
    );
    if (!r.ok) setErro(r.error);
    else await depois();
  };

  if (lista.value.state === "loading") return <LoadingBlock />;
  if (lista.value.state === "error") {
    return <ErrorBlock error={lista.value.error} onRetry={lista.reload} />;
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={convidar}
        className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4"
      >
        <div className="sm:col-span-2">
          <label htmlFor="convite-email" className="mb-1 block text-sm">
            Convidar por e-mail
          </label>
          <input
            id="convite-email"
            type="email"
            value={convite.email}
            onChange={(e) => setConvite({ ...convite, email: e.target.value })}
            required
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="convite-papel" className="mb-1 block text-sm">
            Papel
          </label>
          <select
            id="convite-papel"
            value={convite.role}
            onChange={(e) => setConvite({ ...convite, role: e.target.value })}
            className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
          >
            <option value="member">Membro</option>
            {isOwner && <option value="manager">Administrador</option>}
          </select>
        </div>
        <div className="flex items-end">
          <Button
            variant="primaryContrast"
            type="submit"
            size="sm"
            disabled={ocupado}
          >
            Enviar convite
          </Button>
        </div>
      </form>
      {aviso && (
        <p role="status" className="text-sm text-muted-foreground">
          {aviso}
        </p>
      )}
      {convites.value.state === "ready" &&
        convites.value.data.invites.length > 0 && (
          <div>
            <h2 className="mb-2 text-sm font-medium">Convites pendentes</h2>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {convites.value.data.invites.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <span className="truncate">
                    {c.email} ·{" "}
                    {c.role === "manager" ? "Administrador" : "Membro"}
                  </span>
                  {(isOwner || c.role === "member") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => revogar(c.id)}
                    >
                      Revogar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

      {isOwner && (
        <form
          onSubmit={criar}
          className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4"
        >
          {(
            [
              ["nome", "Nome", "name", "text"],
              ["email", "E-mail", "email", "email"],
              ["senha", "Senha inicial", "password", "password"],
            ] as const
          ).map(([id, rotulo, chave, tipo]) => (
            <div key={id}>
              <label htmlFor={`membro-${id}`} className="mb-1 block text-sm">
                {rotulo}
              </label>
              {tipo === "password" ? (
                <PasswordInput
                  id={`membro-${id}`}
                  value={form[chave]}
                  onChange={(e) =>
                    setForm({ ...form, [chave]: e.target.value })
                  }
                  minLength={8}
                  autoComplete="new-password"
                  required
                  className={campoMembro}
                />
              ) : (
                <input
                  id={`membro-${id}`}
                  type={tipo}
                  value={form[chave]}
                  onChange={(e) =>
                    setForm({ ...form, [chave]: e.target.value })
                  }
                  autoComplete="off"
                  required
                  className={campoMembro}
                />
              )}
            </div>
          ))}
          <div className="flex items-end">
            <Button
              variant="primaryContrast"
              type="submit"
              size="sm"
              disabled={ocupado}
            >
              Criar conta do membro
            </Button>
          </div>
        </form>
      )}

      <PlanNotice error={erro} />

      <ul className="divide-y divide-border rounded-lg border border-border">
        {lista.value.data.members.map((m) => (
          <li
            key={m.id}
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
          >
            <div className="min-w-0">
              <p className="truncate font-medium">
                {m.name}{" "}
                {m.role !== "member" && (
                  <Badge variant="secondary" size="sm">
                    {m.role === "owner" ? "Titular" : "Administrador"}
                  </Badge>
                )}{" "}
                {!m.active && (
                  <Badge variant="default" size="sm">
                    Desligado
                  </Badge>
                )}
              </p>
              <p className="truncate text-sm text-muted-foreground">
                {m.email}
              </p>
            </div>
            {(isOwner ? !m.owner : m.role === "member") && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => alternar(m)}
              >
                {m.active ? "Desligar" : "Religar"}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
