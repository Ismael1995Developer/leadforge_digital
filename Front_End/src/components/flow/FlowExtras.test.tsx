// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { PublicOfferAddon } from "@backend/lib/saas-catalog/public-offer";
import { FlowExtras } from "./FlowExtras";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const usuario: PublicOfferAddon = {
  key: "usuario_extra",
  label: "Usuário extra",
  summary: "+1 Usuários",
  packages: ["plus", "premium"],
  monthlyCents: 1900,
  yearlyCents: null,
  maxUnits: 1,
  immediate: false,
  onSale: true,
};

const quoteBody = {
  quote: {
    effectivePeriodStart: "2032-02-10T03:00:00.000Z",
    lineAmountCents: 1900,
    nextRenewalCents: 8800,
    termsVersion: "t1",
    issuedAt: "2032-01-10T15:00:00.000Z",
  },
  quoteHash: "a".repeat(64),
};

function setup(
  contracted: {
    addonKey: string;
    status: string;
    effectiveFromPeriodStart: string;
    endsAt: string | null;
  }[] = [],
  packageCode = "plus",
) {
  const onChanged = vi.fn();
  render(
    <FlowExtras
      subscriptionId="sub12345678"
      packageCode={packageCode}
      billingCycle="monthly"
      offerAddons={[usuario]}
      contracted={contracted}
      onChanged={onChanged}
    />,
  );
  return onChanged;
}

describe("FlowExtras", () => {
  it("Feature-074.9: extra fora de venda some para quem não tem e só permite cancelar para quem tem", () => {
    const pago: PublicOfferAddon = {
      ...usuario,
      key: "oab_monitoramento",
      label: "OAB no monitoramento",
      maxUnits: 3,
      onSale: false,
    };
    const { container, unmount } = render(
      <FlowExtras
        subscriptionId="sub12345678"
        packageCode="plus"
        billingCycle="monthly"
        offerAddons={[pago]}
        contracted={[]}
        onChanged={() => {}}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    unmount();
    render(
      <FlowExtras
        subscriptionId="sub12345678"
        packageCode="plus"
        billingCycle="monthly"
        offerAddons={[pago]}
        contracted={[
          {
            addonKey: "oab_monitoramento",
            status: "active",
            effectiveFromPeriodStart: "2032-01-10T03:00:00.000Z",
            endsAt: null,
          },
        ]}
        onChanged={() => {}}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Contratar/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cancelar OAB no monitoramento" }),
    ).toBeInTheDocument();
  });

  it("não aparece quando nenhum extra serve ao plano do cliente", () => {
    const { container } = render(
      <FlowExtras
        subscriptionId="sub12345678"
        packageCode="free"
        billingCycle="monthly"
        offerAddons={[usuario]}
        contracted={[]}
        onChanged={() => {}}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("contratar: cotação do servidor, aceite obrigatório e envio sem valor", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(quoteBody), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChanged = setup();

    fireEvent.click(
      screen.getByRole("button", { name: "Contratar Usuário extra" }),
    );
    const confirm = await screen.findByRole("button", {
      name: "Confirmar contratação",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(confirm);

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe("/api/saas/assinaturas/alteracoes");
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toMatch(
      /^[a-z0-9]{16,}$/,
    );
    const sent = JSON.parse(init.body as string);
    expect(sent).toEqual({
      action: "addon_add",
      subscriptionId: "sub12345678",
      addonKey: "usuario_extra",
      quote: { hash: "a".repeat(64), issuedAt: quoteBody.quote.issuedAt },
      consent: { accepted: true, termsVersion: "t1" },
    });
    expect(JSON.stringify(sent)).not.toContain("amountCents");
  });

  it("042.3: extra imediato mostra a parte proporcional e leva ao pagamento", async () => {
    const oab: PublicOfferAddon = {
      ...usuario,
      key: "oab_adicional",
      label: "OAB adicional",
      maxUnits: 4,
      immediate: true,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...quoteBody,
            quote: {
              ...quoteBody.quote,
              activation: "immediate",
              immediateCents: 1234,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ paymentOrderId: "ord_12345678" }), {
          status: 201,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(
      <FlowExtras
        subscriptionId="sub12345678"
        packageCode="plus"
        billingCycle="monthly"
        offerAddons={[oab]}
        contracted={[
          {
            addonKey: "oab_adicional",
            status: "active",
            effectiveFromPeriodStart: "2032-01-10T03:00:00.000Z",
            endsAt: null,
          },
        ]}
        onChanged={() => {}}
      />,
    );
    // Já tem 1 de 4: pode contratar mais uma unidade.
    fireEvent.click(screen.getByRole("button", { name: "Contratar mais um" }));
    expect(await screen.findByText(/Vale já/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s?12,34/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar contratação" }),
    );
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/flow/servico/ord_12345678"),
    );
  });

  it("042.3: no máximo de unidades não oferece contratar mais", () => {
    render(
      <FlowExtras
        subscriptionId="sub12345678"
        packageCode="plus"
        billingCycle="monthly"
        offerAddons={[{ ...usuario, maxUnits: 2 }]}
        contracted={[1, 2].map(() => ({
          addonKey: "usuario_extra",
          status: "active",
          effectiveFromPeriodStart: "2032-01-10T03:00:00.000Z",
          endsAt: null,
        }))}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText("Contratado × 2")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Contratar mais um" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Cancelar um Usuário extra" }),
    ).toBeInTheDocument();
  });

  it("cancelar abre o aviso e só envia depois da confirmação", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onChanged = setup([
      {
        addonKey: "usuario_extra",
        status: "active",
        effectiveFromPeriodStart: "2032-01-10T03:00:00.000Z",
        endsAt: null,
      },
    ]);

    fireEvent.click(
      screen.getByRole("button", { name: "Cancelar Usuário extra" }),
    );
    expect(await screen.findByText(/perdem o acesso/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Sim, cancelar o recurso" }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string)).toEqual({
      action: "addon_remove",
      subscriptionId: "sub12345678",
      addonKey: "usuario_extra",
    });
  });

  it("falha 403 explica a verificação em duas etapas e não recarrega", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(quoteBody), { status: 200 }),
        )
        .mockResolvedValueOnce(new Response("{}", { status: 403 })),
    );
    const onChanged = setup();
    fireEvent.click(
      screen.getByRole("button", { name: "Contratar Usuário extra" }),
    );
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmar contratação" }),
    );
    expect(await screen.findByText(/duas etapas/)).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("Bug-037: extra já contratado (409 na cotação) pede para atualizar a página", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "ADDON_ALREADY_CONTRACTED" }), {
          status: 409,
        }),
      ),
    );
    setup();
    fireEvent.click(
      screen.getByRole("button", { name: "Contratar Usuário extra" }),
    );
    expect(await screen.findByText(/Atualize a página/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("remoção já agendada mostra o fim e não oferece cancelar de novo", () => {
    setup([
      {
        addonKey: "usuario_extra",
        status: "removal_scheduled",
        effectiveFromPeriodStart: "2032-01-10T03:00:00.000Z",
        endsAt: "2032-02-10T03:00:00.000Z",
      },
    ]);
    expect(screen.getByText(/Termina em/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Cancelar Usuário extra/ }),
    ).toBeNull();
  });
});
