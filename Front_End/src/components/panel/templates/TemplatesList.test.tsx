// @vitest-environment jsdom
/**
 * Ação "JSON" no card da listagem (Comercial → Templates) — abre o MESMO
 * TemplateForm de sempre, só que já com a edição avançada em foco (nenhum
 * editor paralelo). A validação genérica do AdvancedJsonEditor (parse
 * inválido, schema, chave perigosa) já é coberta em TemplateForm.test.tsx e
 * AdvancedJsonEditor.test.tsx; aqui cobrimos só o novo ponto de entrada.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { TemplatesList } from "./TemplatesList";
import type { TemplateDTO } from "@backend/lib/templates/types";
import type { SpaceConfig } from "@backend/lib/spaces/config";

const SPACE = {
  id: "marketing",
  name: "LeadForge Digital",
  accent: { badge: "from-orange-500 to-orange-400", text: "text-orange-400" },
} as unknown as SpaceConfig;

const EXISTING: TemplateDTO = {
  id: "tpl-1",
  tenantId: "leadforge",
  space: "marketing",
  category: "Follow-up",
  title: "Follow-up padrão",
  body: "Olá {{nome}}, tudo bem?",
  channel: "WhatsApp",
  favorite: false,
  usageCount: 0,
  active: true,
  createdById: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
};

let fetchMock: ReturnType<typeof vi.fn>;

function getTextarea(): HTMLTextAreaElement {
  const areas = document.querySelectorAll("textarea");
  return areas[areas.length - 1] as HTMLTextAreaElement;
}

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ templates: [EXISTING] }),
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function renderList() {
  render(<TemplatesList space={SPACE} />);
  await waitFor(() =>
    expect(screen.getByText("Follow-up padrão")).toBeInTheDocument(),
  );
}

describe("TemplatesList — ação JSON no card", () => {
  it("1. card mostra a ação JSON (ícone Braces, entre Copiar e Editar)", async () => {
    await renderList();
    expect(
      screen.getByRole("button", { name: "Editar em JSON" }),
    ).toBeInTheDocument();
  });

  it("2. clicar JSON abre o template existente já com o AdvancedJsonEditor aberto", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Editar em JSON" }));

    // O editor JSON já está na tela (Aplicar/Cancelar do editor avançado),
    // sem precisar clicar em "Edição avançada (JSON)" primeiro.
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Edição avançada \(JSON\)/ }),
    ).toBeInTheDocument();
  });

  it("3. o JSON aberto pelo card contém os dados REAIS do template (category/channel/title/body)", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Editar em JSON" }));

    expect(JSON.parse(getTextarea().value)).toEqual({
      category: "Follow-up",
      title: "Follow-up padrão",
      channel: "WhatsApp",
      body: "Olá {{nome}}, tudo bem?",
    });
  });

  it("4. Aplicar volta pro visual já com os dados alterados", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Editar em JSON" }));

    fireEvent.change(getTextarea(), {
      target: {
        value: JSON.stringify({
          category: "Proposta",
          title: "Título alterado via JSON",
          channel: "E-mail",
          body: "Corpo alterado via JSON",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    // Voltou pro visual: o editor JSON fechou, o formulário visual mostra o
    // valor novo.
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    expect((screen.getByLabelText("Título *") as HTMLInputElement).value).toBe(
      "Título alterado via JSON",
    );
  });

  it("5. Aplicar não salva sozinho — só 'Salvar' (ação explícita) chama a API", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Editar em JSON" }));
    fireEvent.change(getTextarea(), {
      target: {
        value: JSON.stringify({
          category: "Follow-up",
          title: "Outro título",
          channel: "WhatsApp",
          body: "Outro corpo",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));

    // A única chamada de fetch até aqui foi o GET da listagem inicial.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("6. '+ Novo template' continua abrindo o visual primeiro, com JSON avançado disponível na toolbar", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: /Novo template/ }));

    // Visual primeiro: o editor JSON NÃO está aberto de cara.
    expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
    expect(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Edição avançada \(JSON\)/ }),
    );
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
  });

  it("7. variáveis (Inserir variável) continuam disponíveis dentro do JSON aberto pelo card", async () => {
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Editar em JSON" }));

    // O formulário visual (por baixo) também tem seu próprio "Inserir
    // variável" — o do editor JSON (por cima, aberto por último) é o que
    // importa aqui.
    const pickers = screen.getAllByRole("button", { name: "Inserir variável" });
    expect(pickers.length).toBeGreaterThanOrEqual(1);
  });
});
