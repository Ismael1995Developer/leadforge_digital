// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { OpeningEmailStatus } from "./OpeningEmailStatus";
import type { TicketOpeningEmailDTO } from "@backend/lib/tickets/types";

/**
 * Como foi o aviso de "nova OS" à equipe — e o reenvio.
 *
 * O envio acontece em segundo plano, depois de a OS já existir; se o SMTP
 * recusa, ninguém está olhando. Esta tela é onde a falha aparece, e o botão só
 * existe quando há o que reenviar.
 */

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function estado(
  over: Partial<TicketOpeningEmailDTO> = {},
): TicketOpeningEmailDTO {
  return {
    status: "FAILED",
    attempts: 1,
    lastError:
      "O servidor recusou as credenciais (usuário ou senha do SMTP). Confira SMTP_USER e SMTP_PASS nas variáveis de ambiente.",
    sentAt: null,
    attemptedAt: "2026-09-21T14:00:00.000Z",
    ...over,
  };
}

const botao = () =>
  screen.queryByRole("button", { name: /Reenviar aviso à equipe/ });

describe("estados", () => {
  it("sem registro nenhum, nada é desenhado", () => {
    const { container } = render(
      <OpeningEmailStatus ticketId="t1" state={null} canResend />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("ENVIADO: uma linha discreta, sem botão — não há o que reenviar", () => {
    render(
      <OpeningEmailStatus
        ticketId="t1"
        state={estado({
          status: "SENT",
          lastError: null,
          sentAt: "2026-09-21T14:05:00.000Z",
        })}
        canResend
      />,
    );

    expect(screen.getByText(/enviado à equipe em/i)).toBeVisible();
    expect(botao()).not.toBeInTheDocument();
  });

  it("EM ANDAMENTO: avisa, sem botão", () => {
    render(
      <OpeningEmailStatus
        ticketId="t1"
        state={estado({ status: "PENDING", lastError: null, attempts: 0 })}
        canResend
      />,
    );
    expect(screen.getByText(/em andamento/i)).toBeVisible();
    expect(botao()).not.toBeInTheDocument();
  });

  it("FALHOU: diz o que houve, a categoria do erro e quantas tentativas", () => {
    render(
      <OpeningEmailStatus
        ticketId="t1"
        state={estado({ attempts: 2 })}
        canResend
      />,
    );

    expect(screen.getByText(/não chegou à equipe/i)).toBeVisible();
    expect(screen.getByText(/recusou as credenciais/i)).toBeVisible();
    expect(screen.getByText(/2 tentativas/)).toBeVisible();
    expect(botao()).toBeInTheDocument();
  });

  it("SEM DESTINATÁRIO: explica e oferece reenviar quando o e-mail for cadastrado", () => {
    render(
      <OpeningEmailStatus
        ticketId="t1"
        state={estado({
          status: "SKIPPED",
          attempts: 0,
          lastError:
            "Nenhum e-mail cadastrado para receber os avisos de novos chamados deste espaço.",
        })}
        canResend
      />,
    );

    expect(screen.getByText(/não foi enviado/i)).toBeVisible();
    expect(screen.getByText(/nenhum e-mail cadastrado/i)).toBeVisible();
    expect(botao()).toBeInTheDocument();
  });

  it("quem não pode reenviar (canResend=false) vê o problema, mas não o botão", () => {
    render(
      <OpeningEmailStatus ticketId="t1" state={estado()} canResend={false} />,
    );

    expect(screen.getByText(/não chegou à equipe/i)).toBeVisible();
    expect(botao()).not.toBeInTheDocument();
  });
});

describe("reenviar", () => {
  function api(
    reenvio: { ok: boolean; status: number; body: unknown },
    depois: unknown,
  ) {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Promise.resolve({
          ok: reenvio.ok,
          status: reenvio.status,
          json: async () => reenvio.body,
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ ticket: depois }),
      });
    });
  }

  it("chama a rota do chamado, mostra a resposta e relê o desfecho gravado", async () => {
    api(
      {
        ok: true,
        status: 200,
        body: {
          ok: true,
          outcome: "SENT",
          message: "Aviso reenviado à equipe.",
        },
      },
      {
        openingEmail: estado({
          status: "SENT",
          lastError: null,
          sentAt: "2026-09-21T15:00:00.000Z",
        }),
      },
    );
    render(<OpeningEmailStatus ticketId="t/1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/painel/tickets/t%2F1/reenviar-abertura",
        { method: "POST" },
      ),
    );
    // A tela passa a mostrar o que o SERVIDOR registrou: enviado.
    expect(await screen.findByText(/enviado à equipe em/i)).toBeVisible();
    expect(botao()).not.toBeInTheDocument();
  });

  it("falha de novo: mostra a categoria devolvida, mantém o botão", async () => {
    api(
      {
        ok: false,
        status: 502,
        body: {
          ok: false,
          outcome: "FAILED",
          error: "Não foi possível conectar ao servidor de e-mail.",
        },
      },
      { openingEmail: estado({ attempts: 2 }) },
    );
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);

    expect(await screen.findByText(/não foi possível conectar/i)).toBeVisible();
    expect(await screen.findByText(/2 tentativas/)).toBeVisible();
    expect(botao()).toBeInTheDocument();
  });

  it("limite de reenvio (429): mostra o que o servidor disse, sem tratar como falha do SMTP", async () => {
    api(
      {
        ok: false,
        status: 429,
        body: {
          ok: false,
          outcome: "RATE_LIMITED",
          reason: "COOLDOWN",
          retryAfterSeconds: 40,
          error:
            "O aviso desta OS acabou de ser reenviado. Aguarde 40 segundos para tentar de novo.",
        },
      },
      { openingEmail: estado() },
    );
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);

    expect(await screen.findByText(/aguarde 40 segundos/i)).toBeVisible();
    // Continua sendo o mesmo aviso pendente: o botão fica para depois do prazo.
    expect(botao()).toBeInTheDocument();
  });

  it("'já foi enviado' não é erro — e o botão some", async () => {
    api(
      {
        ok: true,
        status: 200,
        body: {
          ok: true,
          outcome: "ALREADY_SENT",
          message:
            "O aviso já foi enviado — nada foi reenviado, para não duplicar.",
        },
      },
      {
        openingEmail: estado({
          status: "SENT",
          lastError: null,
          sentAt: "2026-09-21T15:00:00.000Z",
        }),
      },
    );
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);

    await waitFor(() =>
      expect(screen.queryByText(/nada foi reenviado/i)).not.toBeInTheDocument(),
    );
    expect(await screen.findByText(/enviado à equipe em/i)).toBeVisible();
  });

  it("servidor inalcançável: mensagem clara, sem quebrar", async () => {
    fetchMock.mockRejectedValue(new Error("rede"));
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);

    expect(
      await screen.findByText(/não foi possível falar com o servidor/i),
    ).toBeVisible();
    expect(botao()).toBeEnabled();
  });

  it("o botão fica desabilitado durante o envio — clique duplo não dispara duas vezes", async () => {
    let resolver!: (v: unknown) => void;
    fetchMock.mockImplementation((_u: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Promise((r) => (resolver = r))
        : Promise.resolve({ ok: true, json: async () => ({ ticket: {} }) }),
    );
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);

    fireEvent.click(botao() as HTMLElement);
    const enviando = await screen.findByRole("button", { name: /Reenviando/ });
    expect(enviando).toBeDisabled();
    fireEvent.click(enviando);

    expect(
      fetchMock.mock.calls.filter(([, i]) => i?.method === "POST"),
    ).toHaveLength(1);
    resolver({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, message: "ok" }),
    });
  });

  it("a mensagem do erro nunca mostra o erro cru do SMTP", async () => {
    api(
      {
        ok: false,
        status: 502,
        body: {
          ok: false,
          error:
            "O servidor recusou as credenciais (usuário ou senha do SMTP).",
        },
      },
      { openingEmail: estado() },
    );
    render(<OpeningEmailStatus ticketId="t1" state={estado()} canResend />);
    fireEvent.click(botao() as HTMLElement);

    await screen.findByText(/recusou as credenciais/i);
    expect(document.body.textContent).not.toMatch(
      /535|hostinger|Invalid login/i,
    );
  });
});
