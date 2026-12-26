"use client";

import { useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type { AdminAgreementDTO } from "@backend/lib/saas-agreements/admin";
import {
  STATUS_LABEL,
  type AgreementDisplayStatus,
  type AgreementStatus,
} from "@backend/lib/saas-agreements/profile";
import { CONVENIOS_URL, send } from "./api";

const VARIANT = {
  NEGOTIATION: "info",
  ACTIVE: "success",
  PAUSED: "warning",
  ENDED: "default",
  EXPIRED: "error",
} as const satisfies Record<AgreementDisplayStatus, string>;

export function ConvenioStatus({ status }: { status: AgreementDisplayStatus }) {
  return (
    <Badge variant={VARIANT[status]} size="sm">
      {STATUS_LABEL[status]}
    </Badge>
  );
}

const DONE: Record<AgreementStatus, string> = {
  NEGOTIATION: "",
  ACTIVE: "Convênio ativado.",
  PAUSED: "Convênio suspenso: quem já aderiu mantém o desconto.",
  ENDED: "Convênio encerrado.",
};

/** Editar, ativar, suspender e encerrar: iguais na lista e na página. */
export function ConvenioAcoes({
  row,
  onEdit,
  onDone,
  onError,
}: {
  row: AdminAgreementDTO;
  onEdit: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [ending, setEnding] = useState(false);
  const [saving, setSaving] = useState(false);
  if (row.status === "ENDED") return null;

  async function setStatus(status: AgreementStatus) {
    setSaving(true);
    const res = await send(`${CONVENIOS_URL}/${row.id}`, "PATCH", { status });
    setSaving(false);
    setEnding(false);
    if ("error" in res) onError(res.error);
    else onDone(DONE[status]);
  }

  const active = row.status === "ACTIVE";
  return (
    <>
      <Button type="button" variant="ghost" onClick={onEdit}>
        Editar
      </Button>
      <Button
        type="button"
        variant="ghost"
        disabled={saving}
        onClick={() => void setStatus(active ? "PAUSED" : "ACTIVE")}
      >
        {active ? "Suspender" : "Ativar"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="text-red-300"
        onClick={() => setEnding(true)}
      >
        Encerrar
      </Button>
      {ending ? (
        <Modal
          title={`Encerrar o convênio ${row.partnerName}?`}
          onClose={() => (saving ? undefined : setEnding(false))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEnding(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => void setStatus("ENDED")}
              >
                {saving ? "Encerrando…" : "Encerrar convênio"}
              </Button>
            </div>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              Isto é definitivo. Todos ficam sem desconto a partir da próxima
              cobrança (adesões aprovadas: {row.counts.approved}; em análise:{" "}
              {row.counts.pending}). Quem tinha desconto ativo recebe um e-mail.
            </p>
            <p className="text-navy-100/70">
              Para só parar de aceitar gente nova, use Suspender.
            </p>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
