// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import {
  LocationField,
  LocationManualToggle,
  type LocationValue,
} from "./LocationField";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Harness controlado — mesmo jeito que GoogleMapsProspectingView usa o campo
 *  (o modo manual é estado do PAI, não de LocationField — ver seu comentário). */
function Harness({ initial }: { initial: LocationValue }) {
  const [value, setValue] = useState<LocationValue>(initial);
  const [manual, setManual] = useState(false);
  return (
    <>
      <LocationField value={value} onChange={setValue} manual={manual} />
      <LocationManualToggle
        manual={manual}
        onToggle={(next) => {
          setManual(next);
          setValue({ city: "", state: null });
        }}
      />
    </>
  );
}

const municipiosRS = [
  { id: 1, nome: "Caxias do Sul" },
  { id: 2, nome: "Porto Alegre" },
];

describe("LocationField — seletor de Estado/Cidade", () => {
  it("renderiza os 27 estados no select, mostrando nome + sigla", () => {
    render(<Harness initial={{ city: "", state: null }} />);
    const select = screen.getByLabelText("Estado") as HTMLSelectElement;
    expect(select.options).toHaveLength(28); // 27 UFs + "Selecione…"
    expect(
      screen.getByRole("option", { name: "Rio Grande do Sul (RS)" }),
    ).toBeInTheDocument();
  });

  it("cidade começa desabilitada até escolher um estado", () => {
    render(<Harness initial={{ city: "", state: null }} />);
    expect(screen.getByLabelText("Cidade")).toBeDisabled();
  });

  it("selecionar um estado carrega os municípios via IBGE", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => municipiosRS,
    });
    render(<Harness initial={{ city: "", state: null }} />);

    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "RS" },
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "https://servicodados.ibge.gov.br/api/v1/localidades/estados/RS/municipios",
        expect.anything(),
      ),
    );
    await waitFor(() => expect(screen.getByLabelText("Cidade")).toBeEnabled());
  });

  it("trocar de estado limpa a cidade escolhida antes", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => municipiosRS });
    render(<Harness initial={{ city: "Caxias do Sul", state: "RS" }} />);

    const cityInput = screen.getByLabelText("Cidade") as HTMLInputElement;
    expect(cityInput.value).toBe("Caxias do Sul");

    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "SC" },
    });

    expect((screen.getByLabelText("Cidade") as HTMLInputElement).value).toBe(
      "",
    );
  });

  it("falha da API do IBGE mostra erro com botão de tentar novamente, que refaz a busca", async () => {
    // UF exclusiva deste teste — o cache de municípios é por módulo (correto
    // em produção: evita rebuscar ao trocar de estado e voltar), mas por
    // isso persiste entre os `it()` deste arquivo; reusar "SC"/"RS" dos
    // testes acima faria este teste nunca chamar fetch de novo.
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    render(<Harness initial={{ city: "", state: null }} />);

    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "PR" },
    });

    await waitFor(() =>
      expect(
        screen.getByText("Não foi possível carregar os municípios do IBGE."),
      ).toBeInTheDocument(),
    );

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ id: 1, nome: "Florianópolis" }],
    });
    fireEvent.click(screen.getByText("Tentar novamente"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByText("Não foi possível carregar os municípios do IBGE."),
      ).not.toBeInTheDocument(),
    );
  });

  it("falha do IBGE nunca bloqueia a prospecção — o link de localização manual continua acessível", async () => {
    // UF exclusiva deste teste (ver comentário no teste anterior).
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    render(<Harness initial={{ city: "", state: null }} />);

    fireEvent.change(screen.getByLabelText("Estado"), {
      target: { value: "MG" },
    });

    await waitFor(() =>
      expect(
        screen.getByText("Não foi possível carregar os municípios do IBGE."),
      ).toBeInTheDocument(),
    );

    expect(
      screen.getByText(
        "Digitar localização manualmente (fora do Brasil ou região especial)",
      ),
    ).toBeEnabled();
  });

  it("modo manual troca pra texto livre e preserva compatibilidade com busca de fora do Brasil", () => {
    render(<Harness initial={{ city: "", state: null }} />);

    fireEvent.click(
      screen.getByText(
        "Digitar localização manualmente (fora do Brasil ou região especial)",
      ),
    );

    const manualInput = screen.getByLabelText("Localização");
    fireEvent.change(manualInput, { target: { value: "Lisboa, Portugal" } });
    expect((manualInput as HTMLInputElement).value).toBe("Lisboa, Portugal");

    // Voltar pro seletor limpa a cidade manual (evita mandar texto livre
    // junto com um `state` de UF por engano).
    fireEvent.click(screen.getByText("Usar seletor de Estado/Cidade"));
    expect(screen.getByLabelText("Estado")).toBeInTheDocument();
  });
});
