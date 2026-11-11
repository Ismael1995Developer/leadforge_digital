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
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import type { TenantMemberDTO } from "@backend/lib/usuarios/team";
import { flowFetch, jsonInit, useFlowResource, type ApiError } from "./api";
import { ErrorBlock, LimitMeter, LoadingBlock } from "./FlowStates";

const VAZIO = { name: "", email: "", password: "" };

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
      {account.isOwner ? <Titular onChange={conta.reload} /> : <Membro />}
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
        Só o titular da conta gerencia a equipe.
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

function Titular({ onChange }: { onChange: () => void }) {
  const lista = useFlowResource<{ members: TenantMemberDTO[] }>(
    "/api/painel/equipe/membros",
  );
  const [form, setForm] = useState(VAZIO);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ocupado, setOcupado] = useState(false);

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
            <input
              id={`membro-${id}`}
              type={tipo}
              value={form[chave]}
              onChange={(e) => setForm({ ...form, [chave]: e.target.value })}
              minLength={chave === "password" ? 8 : undefined}
              autoComplete={chave === "password" ? "new-password" : "off"}
              required
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
            />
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
                {m.owner && (
                  <Badge variant="secondary" size="sm">
                    Titular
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
            {!m.owner && (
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
