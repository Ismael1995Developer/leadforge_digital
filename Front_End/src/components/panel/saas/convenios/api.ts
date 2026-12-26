/** Chamadas da aba Convênios (Feature-078). Erro vira texto para a tela. */

export const CONVENIOS_URL = "/api/painel/saas/convenios";
export const ADESOES_EVENT = "saas-convenios-changed";

export async function send<T>(
  url: string,
  method: "POST" | "PATCH",
  body: unknown,
): Promise<{ data: T } | { error: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as
      (T & { error?: string }) | null;
    if (res.ok && data) return { data };
    if ((res.status === 400 || res.status === 409) && data?.error) {
      return {
        error:
          data.error === "dados inválidos"
            ? "Confira os campos e tente de novo."
            : data.error,
      };
    }
  } catch {
    // cai na mensagem geral
  }
  return { error: "Não foi possível concluir agora. Tente de novo." };
}

export const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40 disabled:opacity-60";
export const labelCls = "mb-1 block text-xs text-navy-100/60";

/** Aviso quando os dias do convênio não podem ser concedidos hoje. */
export function trialWarning(
  trial: { enabled: boolean; maxDays: number } | undefined,
  days: number,
): string | null {
  if (!trial) return null;
  if (!trial.enabled) {
    return "O teste grátis está desligado: os dias do convênio não serão concedidos.";
  }
  return days > trial.maxDays
    ? `A versão publicada do LegisPro permite até ${trial.maxDays} dias de teste. Com ${days} dias, o convênio será recusado até você publicar uma versão maior.`
    : null;
}

/** Envio de arquivo (logo ou termo). Mesma resposta de `send`. */
export async function sendFile(
  url: string,
  file: File,
): Promise<{ ok: true } | { error: string }> {
  const body = new FormData();
  body.append("file", file);
  try {
    const res = await fetch(url, { method: "POST", body });
    if (res.ok) return { ok: true };
    if (res.status === 413) return { error: "Arquivo muito grande." };
    const data = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (res.status === 400 && data?.error) return { error: data.error };
  } catch {
    // cai na mensagem geral
  }
  return { error: "Não foi possível enviar o arquivo agora. Tente de novo." };
}
