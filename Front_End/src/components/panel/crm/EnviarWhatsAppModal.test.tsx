// @vitest-environment jsdom
/**
 * Envio de WhatsApp a partir de uma mensagem rápida (MessageTemplate) — o
 * ponto real de "envio usa resolução correta" do briefing (§10): ao escolher
 * um template, o texto composto precisa resolver TANTO placeholder legado
 * ({{nome}}) quanto moderno ({{deal.title}}), sem exigir nenhuma chamada
 * nova (mesmos dados já carregados no load()).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { EnviarWhatsAppModal } from "./EnviarWhatsAppModal";
import { fetchStatus } from "@backend/lib/whatsapp/client";

vi.mock("@backend/lib/whatsapp/client", () => ({
  checkNumber: vi.fn(),
  fetchStatus: vi.fn(),
  sendMessage: vi.fn(),
}));

const DEAL = {
  id: "deal-1",
  title: "Implantação SellFlux",
  clientId: "client-1",
  contactId: "contact-1",
  clientName: "Acme Ltda",
  contactName: "Maria Contato",
  assigneeName: "Carla Vendas",
  interest: "Gestão de tráfego",
};

const LEGACY_TEMPLATE = {
  id: "tpl-legacy",
  title: "Follow-up legado",
  category: "Follow-up",
  favorite: false,
  body: "Olá {{nome}}, aqui é {{responsavel}} da {{empresa}}.",
};

const MODERN_TEMPLATE = {
  id: "tpl-modern",
  title: "Follow-up moderno",
  category: "Follow-up",
  favorite: false,
  body: "Olá {{client.contactName}}, sobre {{deal.title}} ({{deal.interest}}).",
};

function mockFetchRoutes() {
  return vi.fn((url: string) => {
    if (url === "/api/painel/crm/deal-1") {
      return Promise.resolve({ ok: true, json: async () => ({ deal: DEAL }) });
    }
    if (url === "/api/painel/crm/contatos") {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          contacts: [
            {
              id: "contact-1",
              name: "Maria Contato",
              whatsapp: "5511999999999",
              clientId: "client-1",
            },
          ],
        }),
      });
    }
    if (url.startsWith("/api/painel/propostas")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ proposals: [] }),
      });
    }
    if (url.startsWith("/api/painel/templates")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ templates: [LEGACY_TEMPLATE, MODERN_TEMPLATE] }),
      });
    }
    return Promise.resolve({ ok: false, json: async () => ({}) });
  });
}

beforeEach(() => {
  vi.stubGlobal("fetch", mockFetchRoutes());
  vi.mocked(fetchStatus).mockResolvedValue({
    id: "test-session",
    status: "connected",
    updatedAt: Date.now(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EnviarWhatsAppModal — resolução de variáveis ao escolher um template", () => {
  it("1. template LEGADO continua resolvendo exatamente como antes (compatibilidade)", async () => {
    render(
      <EnviarWhatsAppModal
        dealId="deal-1"
        spaceId="marketing"
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Mensagem rápida")).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText("Mensagem rápida"), {
      target: { value: "tpl-legacy" },
    });

    const textarea = screen.getByPlaceholderText(
      "Escreva a mensagem...",
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe(
      "Olá Maria Contato, aqui é Carla Vendas da Acme Ltda.",
    );
  });

  it("2. template com variável MODERNA (nova) resolve corretamente no compose", async () => {
    render(
      <EnviarWhatsAppModal
        dealId="deal-1"
        spaceId="marketing"
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Mensagem rápida")).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText("Mensagem rápida"), {
      target: { value: "tpl-modern" },
    });

    const textarea = screen.getByPlaceholderText(
      "Escreva a mensagem...",
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe(
      "Olá Maria Contato, sobre Implantação SellFlux (Gestão de tráfego).",
    );
  });

  it("3. mensagem composta continua livremente editável antes do envio (não é read-only)", async () => {
    render(
      <EnviarWhatsAppModal
        dealId="deal-1"
        spaceId="marketing"
        onClose={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Mensagem rápida")).toBeInTheDocument(),
    );
    fireEvent.change(screen.getByLabelText("Mensagem rápida"), {
      target: { value: "tpl-modern" },
    });

    const textarea = screen.getByPlaceholderText(
      "Escreva a mensagem...",
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Texto editado à mão" } });
    expect(textarea.value).toBe("Texto editado à mão");
  });
});
