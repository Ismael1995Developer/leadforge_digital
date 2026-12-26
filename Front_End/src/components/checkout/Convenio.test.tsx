// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { AgreementOffer } from "@backend/lib/saas-agreements/join";
import { ConvenioAviso, ConvenioCheckout } from "./Convenio";
import { TesteLegispro } from "./TesteLegispro";

const offer: AgreementOffer = {
  code: "PARCEIRO",
  partnerName: "Parceiro",
  trialDays: 30,
  discount: "25% de desconto por 24 meses",
  requirements: { oabUfs: ["RS"], cpf: false },
  needsApproval: true,
  unavailable: null,
};

type Reply = { status: number; body: object };
function stub(reply: (url: string, init?: RequestInit) => Reply) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const r = reply(url, init);
      return new Response(JSON.stringify(r.body), { status: r.status });
    }),
  );
  return calls;
}
const fill = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("convênio no checkout (Feature-078)", () => {
  it("pede só o que o convênio exige e envia a adesão", async () => {
    const calls = stub((_, init) =>
      init?.method === "POST"
        ? { status: 200, body: { agreement: {} } }
        : { status: 200, body: { convenio: offer } },
    );
    const onJoined = vi.fn();
    render(
      <ConvenioCheckout
        code="PARCEIRO"
        onJoined={onJoined}
        onCancel={vi.fn()}
      />,
    );
    const send = await screen.findByRole("button", { name: "Usar o convênio" });
    expect(send).toBeDisabled();
    expect(screen.queryByLabelText("CPF")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Estado")).toHaveValue("RS");
    fill(/Nome completo/, "Pessoa Fictícia");
    fill(/Número da OAB/, "12345");
    fireEvent.click(send);
    await waitFor(() => expect(onJoined).toHaveBeenCalled());
    expect(calls[1]).toEqual({
      url: "/api/saas/assinaturas/convenio",
      body: {
        codigo: "PARCEIRO",
        nome: "Pessoa Fictícia",
        oab: "12345",
        uf: "RS",
      },
    });
  });

  it("mostra a recusa e deixa seguir sem o convênio", async () => {
    stub(() => ({
      status: 200,
      body: { convenio: { ...offer, unavailable: "Este convênio venceu." } },
    }));
    const onCancel = vi.fn();
    render(
      <ConvenioCheckout
        code="PARCEIRO"
        onJoined={vi.fn()}
        onCancel={onCancel}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("venceu");
    fireEvent.click(screen.getByRole("button", { name: /Seguir sem/ }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("em análise avisa da cobrança cheia e, no anual, recomenda esperar", () => {
    const a = {
      code: "PARCEIRO",
      partnerName: "Parceiro",
      state: "pending" as const,
      discount: offer.discount,
    };
    const { rerender } = render(
      <ConvenioAviso agreement={a} cycle="monthly" />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/sem o desconto/);
    expect(screen.getByRole("status")).not.toHaveTextContent(/esperar/);
    rerender(<ConvenioAviso agreement={a} cycle="yearly" />);
    expect(screen.getByRole("status")).toHaveTextContent(/esperar/);
    rerender(
      <ConvenioAviso agreement={{ ...a, state: "active" }} cycle="yearly" />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("convênio no teste grátis (Feature-078)", () => {
  it("recusa do servidor volta ao formulário com os dados, e dá para seguir com o padrão", async () => {
    let refused = false;
    const calls = stub((url) => {
      if (url.endsWith("/concluir")) {
        if (refused) return { status: 200, body: { ok: true } };
        refused = true;
        return {
          status: 409,
          body: { error: "Dados já usados.", code: "AGREEMENT_REFUSED" },
        };
      }
      return { status: 200, body: { stage: "ready", endsAt: null } };
    });
    render(<TesteLegispro initial="convenio" convenio={offer} />);
    fill(/Nome completo/, "Pessoa Fictícia");
    fill(/Número da OAB/, "12345");
    fireEvent.click(screen.getByRole("button", { name: /Usar o convênio/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("já usados");
    expect(screen.getByLabelText(/Número da OAB/)).toHaveValue("12345");
    fireEvent.click(screen.getByRole("button", { name: /teste padrão/ }));
    await screen.findByText(/escritório está pronto/);
    const sent = calls.filter((c) => c.url.endsWith("/concluir"));
    expect(sent[0]!.body).toMatchObject({
      convenio: { codigo: "PARCEIRO", uf: "RS" },
    });
    expect(sent[1]!.body).toEqual({ action: "provision_trial" });
    expect(screen.queryByText(/em análise/)).not.toBeInTheDocument();
  });

  it("sem link, oferece o campo do código; com link, mostra o convênio", () => {
    stub(() => ({ status: 200, body: { siteKey: null } }));
    const { unmount } = render(<TesteLegispro initial="conta" />);
    expect(screen.getByText("Tenho um convênio")).toBeInTheDocument();
    unmount();
    render(<TesteLegispro initial="conta" convenio={offer} />);
    expect(screen.getByText(/30 dias grátis e 25%/)).toBeInTheDocument();
  });
});
