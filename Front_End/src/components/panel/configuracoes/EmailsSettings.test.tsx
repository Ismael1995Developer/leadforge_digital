// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { EmailsSettings } from "./EmailsSettings";
import { getSpace } from "@backend/lib/spaces/config";

const space = getSpace("myfamily");
const fetchMock = vi.fn();

function json(data: unknown, ok = true) {
  return Promise.resolve({
    ok,
    json: async () => data,
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockApis(opts?: {
  cc?: string[];
  configured?: boolean;
  putError?: string;
}) {
  const cc = opts?.cc ?? [];
  const configured = opts?.configured ?? cc.length > 0;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/destinatarios")) {
      return json({
        space: "myfamily",
        spaceName: "MyFamily",
        clientScope: "DEDICATED_CLIENT",
        selectedClientId: null,
        spaceWide: [],
        clientScoped: [],
      });
    }
    if (u.includes("/preview")) {
      return json({
        subject: "Assunto preview",
        html: "<p>corpo</p>",
        ccEmails: cc,
        configured,
        toDescription: "Equipe",
        replyToDescription: "Solicitante",
        senderProfileLabel: "Suporte",
        templateSourceLabel: "Padrão do sistema",
        sanitizationStripped: false,
        note: "Preview com dados fictícios — nenhum e-mail foi enviado.",
      });
    }
    if (u.includes("/template")) {
      if (init?.method === "PUT") {
        const body = init.body ? JSON.parse(String(init.body)) : {};
        if (body.restoreDefault) {
          return json({
            eventKey: "ticket.opened",
            space: "myfamily",
            subjectTemplate: null,
            bodyTemplate: null,
            active: false,
            configured: false,
            source: "SYSTEM",
            sourceLabel: "Padrão do sistema",
            allowedVariables: ["ticket.number", "panelUrl"],
            variableDefs: [
              { key: "ticket.number", type: "TEXT", label: "Número" },
              { key: "panelUrl", type: "URL", label: "URL" },
            ],
          });
        }
        return json({
          eventKey: "ticket.opened",
          space: "myfamily",
          subjectTemplate: body.subjectTemplate,
          bodyTemplate: body.bodyTemplate,
          active: true,
          configured: true,
          source: "SPACE_OVERRIDE",
          sourceLabel: "Personalizado para este Space",
          allowedVariables: ["ticket.number", "panelUrl"],
          variableDefs: [
            { key: "ticket.number", type: "TEXT", label: "Número" },
            { key: "panelUrl", type: "URL", label: "URL" },
          ],
          sanitizationStripped: false,
        });
      }
      return json({
        eventKey: "ticket.opened",
        space: "myfamily",
        subjectTemplate: null,
        bodyTemplate: null,
        active: false,
        configured: false,
        source: "SYSTEM",
        sourceLabel: "Padrão do sistema",
        allowedVariables: ["ticket.number", "panelUrl"],
        variableDefs: [
          { key: "ticket.number", type: "TEXT", label: "Número" },
          { key: "panelUrl", type: "URL", label: "URL" },
        ],
      });
    }
    if (init?.method === "PUT") {
      if (opts?.putError) {
        return json({ error: opts.putError }, false);
      }
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (body.restoreDefault) {
        return json({
          eventKey: "ticket.opened",
          space: "myfamily",
          status: "AVAILABLE",
          label: "Abertura da OS",
          toRole: "equipe",
          ccEmails: [],
          configured: false,
        });
      }
      return json({
        eventKey: "ticket.opened",
        space: "myfamily",
        status: "AVAILABLE",
        label: "Abertura da OS",
        toRole: "equipe",
        ccEmails: body.ccEmails ?? [],
        configured: true,
      });
    }
    return json({
      eventKey: "ticket.opened",
      space: "myfamily",
      status: "AVAILABLE",
      label: "Abertura da OS",
      toRole: "equipe",
      ccEmails: cc,
      configured,
    });
  });
}

describe("EmailsSettings", () => {
  it("mostra o Space ativo e lista o registry", async () => {
    mockApis();
    render(<EmailsSettings space={space} />);
    expect(await screen.findByText("Space ativo")).toBeVisible();
    expect(screen.getAllByText("MyFamily").length).toBeGreaterThan(0);
    expect(screen.getByText(/Destinatários em cópia/i)).toBeVisible();
    expect(screen.getByText(/Remetente previsto/i)).toBeVisible();
    expect(screen.getAllByText("Suporte").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Cópia \(CC\)/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Permitido").length).toBeGreaterThan(0);
    expect(screen.getByText("DEDICATED_CLIENT")).toBeVisible();
    expect(
      screen.getByRole("navigation", { name: /Eventos de e-mail/i }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Abertura da OS/i }),
    ).toBeVisible();
    expect(screen.getAllByText("CONFIGURÁVEL").length).toBeGreaterThan(0);
    expect(screen.getAllByText("RESERVADO").length).toBeGreaterThan(0);
  });

  it("AVAILABLE é editável; RESERVED bloqueia campos", async () => {
    mockApis();
    render(<EmailsSettings space={space} />);
    await screen.findByLabelText(/^CC 1$/i);
    expect(screen.getByLabelText(/^CC 1$/i)).not.toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /SLA em risco/i }));
    await waitFor(() =>
      expect(screen.getByText(/Somente notificação interna/i)).toBeVisible(),
    );
    expect(screen.getByLabelText(/^CC 1$/i)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Salvar configuração/i }),
    ).not.toBeInTheDocument();
  });

  it("aprovação com token bloqueia CC na UI", async () => {
    mockApis();
    render(<EmailsSettings space={space} />);
    await screen.findByLabelText(/^CC 1$/i);
    fireEvent.click(
      screen.getByRole("button", { name: /Aprovação necessária/i }),
    );
    await waitFor(() =>
      expect(screen.getByText(/link\/token de aprovação/i)).toBeVisible(),
    );
    expect(screen.getByLabelText(/^CC 1$/i)).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /Salvar configuração/i }),
    ).not.toBeInTheDocument();
  });

  it("carrega CCs existentes e salva 2", async () => {
    mockApis({ cc: ["a@x.com"], configured: true });
    render(<EmailsSettings space={space} />);
    expect(await screen.findByDisplayValue("a@x.com")).toBeVisible();
    expect(screen.getByText(/Personalizado para este Space/i)).toBeVisible();

    fireEvent.change(screen.getByLabelText(/^CC 2$/i), {
      target: { value: "b@y.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Salvar configuração/i }),
    );

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(
        (c) => (c[1] as RequestInit | undefined)?.method === "PUT",
      );
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put![1].body))).toEqual({
        ccEmails: ["a@x.com", "b@y.com"],
      });
    });
  });

  it("restaura padrão", async () => {
    mockApis({ cc: ["a@x.com"], configured: true });
    render(<EmailsSettings space={space} />);
    await screen.findByDisplayValue("a@x.com");
    fireEvent.click(screen.getByRole("button", { name: /Restaurar padrão/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/^CC 1$/i)).toHaveValue("");
    });
    const put = fetchMock.mock.calls.find(
      (c) =>
        (c[1] as RequestInit | undefined)?.method === "PUT" &&
        String(c[1]?.body).includes("restoreDefault"),
    );
    expect(put).toBeTruthy();
  });

  it("exibe erro amigável do backend", async () => {
    mockApis({ putError: "Informe um e-mail de cópia válido." });
    render(<EmailsSettings space={space} />);
    await screen.findByLabelText(/^CC 1$/i);
    fireEvent.change(screen.getByLabelText(/^CC 1$/i), {
      target: { value: "ok@x.com" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Salvar configuração/i }),
    );
    expect(
      await screen.findByText(/Informe um e-mail de cópia válido/i),
    ).toBeVisible();
  });

  it("preview não usa sendEmail — só fetch /preview", async () => {
    mockApis();
    render(<EmailsSettings space={space} />);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) => String(c[0]).includes("/preview")),
      ).toBe(true);
    });
    expect(await screen.findByTitle("Preview do e-mail")).toBeInTheDocument();
    const iframe = screen.getByTitle("Preview do e-mail");
    expect(iframe).toHaveAttribute("sandbox", "");
    expect(
      within(iframe.parentElement!).queryByText(/nenhum e-mail foi enviado/i),
    ).toBeTruthy();
  });

  it("layout empilha lista e formulário (sem overflow estrutural)", async () => {
    mockApis();
    const { container } = render(<EmailsSettings space={space} />);
    await screen.findByLabelText(/^CC 1$/i);
    await screen.findByTitle("Preview do e-mail");
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toMatch(/space-y-4/);
    expect(container.querySelector(".lg\\:flex-row")).toBeTruthy();
    expect(container.querySelector(".overflow-hidden")).toBeTruthy();
  });
});
