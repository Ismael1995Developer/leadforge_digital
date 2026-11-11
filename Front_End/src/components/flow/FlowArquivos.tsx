"use client";

/**
 * Arquivos do cliente SaaS (Feature-017.6): enviar, baixar e excluir. O limite
 * de armazenamento e o uso vêm do servidor; o envio acima do teto volta como
 * 409 e a tela mostra o aviso. O download passa pela rota do núcleo, que serve
 * o arquivo com o tipo seguro.
 */

import { useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import type { CoreFileDTO } from "@backend/lib/arquivos/core";
import type { FlowAccountDTO } from "@backend/lib/saas-quota/account";
import { formatBytes } from "@backend/lib/tickets/attachments";
import { flowFetch, useFlowResource, type ApiError } from "./api";
import { EmptyBlock, ErrorBlock, LimitMeter, LoadingBlock } from "./FlowStates";

const BASE = "/api/painel/arquivos/itens";
const MAX_BYTES = 25 * 1024 * 1024;

export function FlowArquivos() {
  const lista = useFlowResource<{ files: CoreFileDTO[] }>(BASE);
  const conta = useFlowResource<{ account: FlowAccountDTO }>("/api/flow/conta");
  const campo = useRef<HTMLInputElement>(null);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [excluindo, setExcluindo] = useState<string | null>(null);

  if (lista.value.state === "loading") return <LoadingBlock />;
  if (lista.value.state === "error") {
    return <ErrorBlock error={lista.value.error} onRetry={lista.reload} />;
  }
  const files = lista.value.data.files;
  const armazenamento =
    conta.value.state === "ready"
      ? conta.value.data.account.modules
          .find((m) => m.key === "flow.crm")
          ?.limits.find((l) => l.metric === "storageMb")
      : undefined;
  const somenteLeitura =
    conta.value.state === "ready" &&
    conta.value.data.account.modules.find((m) => m.key === "flow.crm")
      ?.state === "read_only";

  const atualizar = async () => {
    await lista.reload();
    await conta.reload();
  };

  const enviar = async (arquivo: File) => {
    setErro(null);
    if (arquivo.size > MAX_BYTES) {
      setErro({
        status: 400,
        code: null,
        message: "Arquivo acima do limite de 25 MB.",
      });
      return;
    }
    setOcupado(true);
    const dados = new FormData();
    dados.append("file", arquivo);
    const r = await flowFetch(BASE, { method: "POST", body: dados });
    setOcupado(false);
    if (campo.current) campo.current.value = "";
    if (!r.ok) {
      setErro(r.error);
      return;
    }
    await atualizar();
  };

  const excluir = async (id: string) => {
    setErro(null);
    const r = await flowFetch(`${BASE}/${id}`, { method: "DELETE" });
    setExcluindo(null);
    if (!r.ok) setErro(r.error);
    else await atualizar();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Arquivos</h1>
        {armazenamento && (
          <div className="w-full max-w-xs">
            <LimitMeter {...armazenamento} />
          </div>
        )}
      </div>

      <div className="rounded-lg border border-border p-4">
        <label htmlFor="arquivo-envio" className="mb-1 block text-sm">
          Enviar arquivo (até 25 MB)
        </label>
        <input
          id="arquivo-envio"
          ref={campo}
          type="file"
          disabled={somenteLeitura || ocupado}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void enviar(f);
          }}
          className="block w-full text-sm"
        />
        {ocupado && (
          <p role="status" className="mt-2 text-sm text-muted-foreground">
            Enviando…
          </p>
        )}
      </div>

      {somenteLeitura && (
        <PlanNotice
          error={{
            status: 409,
            code: "PLAN_READ_ONLY",
            message: "Seu plano permite só consultar os arquivos no momento.",
          }}
        />
      )}
      <PlanNotice error={erro} />

      {files.length === 0 ? (
        <EmptyBlock
          title="Nenhum arquivo ainda"
          hint="Envie o primeiro acima."
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {files.map((f) => (
            <li
              key={f.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{f.fileName}</p>
                <p className="text-sm text-muted-foreground">
                  {formatBytes(f.size)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`${BASE}/${f.id}/download`}
                  className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2"
                >
                  Baixar
                </a>
                {excluindo === f.id ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => excluir(f.id)}
                    >
                      Confirmar exclusão
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setExcluindo(null)}
                    >
                      Cancelar
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setExcluindo(f.id)}
                  >
                    Excluir
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
