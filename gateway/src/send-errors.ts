import { SendPausedError } from "./session";

/** Código que o site lê (`GatewayError.code`) para reconhecer a pausa. */
export const SEND_PAUSED_ERROR_CODE = "SEND_PAUSED";

/**
 * Resposta HTTP de um envio que falhou. Envio pausado vira 423 com código
 * próprio — o site diferencia de uma falha comum (409) e os fluxos não
 * reagendam o passo para depois.
 */
export function sendFailure(err: unknown): {
  status: number;
  body: { error: string; errorCode?: string };
} {
  if (err instanceof SendPausedError) {
    return {
      status: 423,
      body: { error: err.message, errorCode: SEND_PAUSED_ERROR_CODE },
    };
  }
  return { status: 409, body: { error: (err as Error).message } };
}
