// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import {
  ExternalAddonLinksField,
  type ExternalAddonLinkValue,
} from "./ExternalAddonLinksField";

const OPTIONS = [
  {
    id: "addon-postiz",
    commercialName: "Publicação Automatizada em Redes Sociais",
    featureKey: "social.publishing",
    active: true,
    salePrice: 12.83,
    saleBillingPeriod: "MONTHLY" as const,
  },
  {
    id: "addon-umami",
    commercialName: "Analytics de Tráfego",
    featureKey: "analytics.traffic",
    active: true,
    salePrice: 50,
    saleBillingPeriod: "MONTHLY" as const,
  },
];

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ addons: OPTIONS }),
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Harness controlado: espelha o ServicoForm (categoria + links no estado). */
function Harness({
  initialCategory = "",
  initialLinks = [],
}: {
  initialCategory?: string;
  initialLinks?: ExternalAddonLinkValue[];
}) {
  const [category, setCategory] = useState(initialCategory);
  const [links, setLinks] = useState<ExternalAddonLinkValue[]>(initialLinks);
  return (
    <>
      <select
        aria-label="Categoria"
        value={category}
        onChange={(event) => setCategory(event.target.value)}
      >
        <option value="">—</option>
        <option value="soc">Redes Sociais e Conteúdo</option>
        <option value="ads">Tráfego Pago e Performance</option>
      </select>
      <ExternalAddonLinksField
        value={links}
        onChange={setLinks}
        serviceCategoryId={category}
      />
      <output data-testid="links">{JSON.stringify(links)}</output>
    </>
  );
}

function links() {
  return JSON.parse(screen.getByTestId("links").textContent || "[]");
}

describe("ExternalAddonLinksField — preset por categoria", () => {
  it("escolher Redes Sociais marca a publicação automatizada como INCLUÍDO", async () => {
    render(<Harness />);
    await waitFor(() =>
      expect(
        screen.getByText("Publicação Automatizada em Redes Sociais"),
      ).toBeInTheDocument(),
    );
    expect(links()).toEqual([]);

    fireEvent.change(screen.getByLabelText("Categoria"), {
      target: { value: "soc" },
    });

    await waitFor(() =>
      expect(links()).toEqual([
        expect.objectContaining({
          externalAddonId: "addon-postiz",
          saleMode: "INCLUDED",
          quantity: 1,
        }),
      ]),
    );
  });

  it("categoria que não é de redes sociais não recebe o recurso", async () => {
    render(<Harness />);
    await waitFor(() =>
      expect(
        screen.getByText("Publicação Automatizada em Redes Sociais"),
      ).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText("Categoria"), {
      target: { value: "ads" },
    });

    await waitFor(() => expect(links()).toEqual([]));
  });

  it("abrir serviço já salvo NÃO re-marca recurso que o admin tirou de propósito", async () => {
    // Categoria já é "soc" desde o início e a lista de links está vazia:
    // é exatamente o serviço em que alguém desmarcou o recurso e salvou.
    render(<Harness initialCategory="soc" />);
    await waitFor(() =>
      expect(
        screen.getByText("Publicação Automatizada em Redes Sociais"),
      ).toBeInTheDocument(),
    );

    await waitFor(() => expect(links()).toEqual([]));
    expect(screen.getAllByRole("checkbox")[0]).not.toBeChecked();
  });

  it("não duplica o vínculo quando o recurso já está selecionado", async () => {
    render(
      <Harness
        initialLinks={[
          {
            externalAddonId: "addon-postiz",
            saleMode: "OPTIONAL",
            quantity: 1,
          },
        ]}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByText("Publicação Automatizada em Redes Sociais"),
      ).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText("Categoria"), {
      target: { value: "soc" },
    });

    await waitFor(() => expect(links()).toHaveLength(1));
    // Preserva a escolha manual do admin em vez de sobrescrever pra INCLUDED.
    expect(links()[0].saleMode).toBe("OPTIONAL");
  });

  it("mostra que o recurso é incluído por padrão naquela categoria", async () => {
    render(<Harness initialCategory="soc" />);

    await waitFor(() =>
      expect(screen.getByText("incluído por padrão")).toBeInTheDocument(),
    );
  });

  it("marcar um recurso à mão continua entrando como OPCIONAL", async () => {
    render(<Harness />);
    await waitFor(() =>
      expect(screen.getByText("Analytics de Tráfego")).toBeInTheDocument(),
    );

    const umamiCheckbox = screen.getAllByRole("checkbox")[1];
    fireEvent.click(umamiCheckbox);

    await waitFor(() =>
      expect(links()).toEqual([
        expect.objectContaining({
          externalAddonId: "addon-umami",
          saleMode: "OPTIONAL",
        }),
      ]),
    );
  });
});
