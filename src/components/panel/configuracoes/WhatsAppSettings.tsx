"use client";

import { useState } from "react";
import { Loader2, LogOut, ShieldAlert, Smartphone } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/utils/utils";
import type { SpaceId } from "@/lib/spaces/config";
import { statusInfo } from "@/lib/whatsapp/ui";
import { QrImage } from "@/components/panel/whatsapp/QrImage";
import { useWhatsApp } from "@/components/panel/whatsapp/WhatsAppProvider";

/** Conexão dos números de WhatsApp (uma conta por espaço). Só admin chega aqui. */
export function WhatsAppSettings() {
  const { accountIds } = useWhatsApp();

  if (accountIds.length === 0) {
    return (
      <p className="text-sm text-navy-100/50">
        Nenhuma conta de WhatsApp disponível para o seu acesso.
      </p>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {accountIds.map((id) => (
        <AccountCard key={id} account={id} />
      ))}
    </div>
  );
}

function AccountCard({ account }: { account: SpaceId }) {
  const { labelOf, statusOf, phoneOf, qrOf, connect, logout } = useWhatsApp();
  const status = statusOf(account);
  const qr = qrOf(account);
  const phone = phoneOf(account);
  const st = statusInfo(status);
  const [busy, setBusy] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);

  const doConnect = async () => {
    setBusy(true);
    try {
      await connect(account);
    } finally {
      setBusy(false);
    }
  };

  const doLogout = async () => {
    setBusy(true);
    try {
      await logout(account);
    } finally {
      setBusy(false);
      setConfirmingLogout(false);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
          <FaWhatsapp className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">
            {labelOf(account)}
          </p>
          <span className="inline-flex items-center gap-1.5 text-xs">
            <span className={cn("h-2 w-2 rounded-full", st.dot)} />
            <span className={st.text}>{st.label}</span>
            {phone && status === "connected" && (
              <span className="text-navy-100/40">· {phone}</span>
            )}
          </span>
        </div>
      </div>

      {status === "connected" ? (
        confirmingLogout ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={doLogout}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-500/90 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              Confirmar
            </button>
            <button
              type="button"
              onClick={() => setConfirmingLogout(false)}
              disabled={busy}
              className="rounded-lg border border-white/10 px-3 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingLogout(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
            Desconectar número
          </button>
        )
      ) : status === "qr" && qr ? (
        <div className="flex flex-col items-center gap-3">
          <QrImage value={qr} size={200} />
          <p className="max-w-[17rem] text-center text-xs leading-relaxed text-navy-100/50">
            No celular:{" "}
            <strong className="text-navy-100/80">
              WhatsApp → Aparelhos conectados → Conectar aparelho
            </strong>{" "}
            e aponte para o código. Ele renova sozinho.
          </p>
        </div>
      ) : status === "connecting" || status === "qr" ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-navy-100/50">
          <Loader2 className="h-4 w-4 animate-spin" />
          Iniciando conexão…
        </div>
      ) : (
        <button
          type="button"
          onClick={doConnect}
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.01] active:scale-95 disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Smartphone className="h-4 w-4" />
          )}
          Conectar por QR code
        </button>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-navy-100/30">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        Use um número dedicado ao atendimento (risco de bloqueio).
      </p>
    </div>
  );
}
