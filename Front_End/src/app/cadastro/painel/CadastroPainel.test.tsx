// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Feature-076.7: o cartão de métodos de acesso usa o roteador e o signIn.
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));

import { CadastroPainel } from "./CadastroPainel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pendente = {
  organizationName: "Oficina",
  productKey: "leadforge_flow",
  emailVerified: true,
  twoFactorEnabled: false,
  backupCodesRemaining: 0,
  deferred: false,
  provisioned: false,
  endsAt: null,
  promotionApplies: false,
  intent: null,
  services: [] as [],
};

describe("CadastroPainel", () => {
  // Regressão (Bug-019): o SegurancaCard usa as cores do painel escuro
  // (título `text-white`). No fundo claro do cadastro, o título "Verificação
  // em duas etapas" ficava branco sobre branco e a descrição quase sumia.
  it("mostra o cartão de 2FA sobre a superfície escura para a qual ele foi desenhado", () => {
    render(
      <CadastroPainel initial={pendente} email="pessoa@example.invalid" />,
    );
    const titulo = screen.getByRole("heading", {
      name: "Verificação em duas etapas",
    });
    expect(titulo.closest(".bg-navy-950")).not.toBeNull();
  });

  it("sem 2FA nem adiamento oferece adiar e não oferece criar a organização", () => {
    render(
      <CadastroPainel initial={pendente} email="pessoa@example.invalid" />,
    );
    expect(screen.getByRole("button", { name: "Adiar uma vez" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Criar organização" }),
    ).toBeNull();
  });

  // Regressão (Bug-020): o SegurancaCard ativava o 2FA só no próprio estado.
  // O painel continuava com `twoFactorEnabled: false`, oferecia "Adiar uma
  // vez" e escondia "Criar organização" até recarregar a página.
  it("depois de ativar o 2FA oferece criar a organização sem recarregar", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const body = url.endsWith("/2fa/setup")
        ? { qr: "data:image/png;base64,AA", secret: "JBSWY3DPEHPK3PXP" }
        : { backupCodes: ["AAAA-BBBB"] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <CadastroPainel initial={pendente} email="pessoa@example.invalid" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Ativar 2FA" }));
    fireEvent.change(await screen.findByPlaceholderText("000000"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar e ativar" }));

    expect(
      await screen.findByRole("button", { name: "Criar organização" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Adiar uma vez" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Bug-020 (segunda face): o cartão dizia "0 código(s) de backup" logo
    // depois de entregar os códigos.
    fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
    expect(backupLine().textContent).toContain("Você tem 1 código(s)");
  });

  it("mostra quantos códigos de backup restam para quem já ativou o 2FA", () => {
    render(
      <CadastroPainel
        initial={{
          ...pendente,
          twoFactorEnabled: true,
          backupCodesRemaining: 5,
        }}
        email="pessoa@example.invalid"
      />,
    );
    expect(backupLine().textContent).toContain("Você tem 5 código(s)");
  });
});

function backupLine(): HTMLElement {
  return screen.getByText(
    (_, el) =>
      el?.tagName === "P" && /^Você tem \d+ código/.test(el.textContent ?? ""),
  );
}

describe("CadastroPainel sem período de teste (Feature-048.3)", () => {
  it("organização criada sem trial explica que o uso começa na contratação e não oferece criar de novo", () => {
    render(
      <CadastroPainel
        initial={{
          ...pendente,
          twoFactorEnabled: true,
          provisioned: true,
          endsAt: null,
          promotionApplies: false,
        }}
        email="pessoa@example.invalid"
      />,
    );
    expect(
      screen.queryByText(/Este produto não tem período de teste/),
    ).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Criar organização" }),
    ).toBeNull();
    expect(screen.queryByText(/90 dias/)).toBeNull();
  });
});

describe("CadastroPainel com métodos de acesso (Feature-076.7)", () => {
  const methods = {
    email: "pessoa@example.invalid",
    hasPassword: true,
    twoFactorEnabled: false,
    eligible: true,
    identities: [],
    linkable: [{ provider: "google" as const, label: "Google" }],
    pendingLink: null,
    reauthenticated: false,
    reauthSecondFactor: "email" as const,
  };

  it("com o Google ligado, oferece vincular aqui mesmo, no fundo escuro", () => {
    render(
      <CadastroPainel
        initial={pendente}
        email="pessoa@example.invalid"
        methods={methods}
      />,
    );
    const vincular = screen.getByRole("button", { name: /Vincular Google/ });
    expect(vincular.closest(".bg-navy-950")).not.toBeNull();
  });

  it("sem provedor ligado e com senha, a tela fica como antes", () => {
    render(
      <CadastroPainel
        initial={pendente}
        email="pessoa@example.invalid"
        methods={{ ...methods, linkable: [] }}
      />,
    );
    expect(screen.queryByText(/Métodos de acesso/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Vincular/ })).toBeNull();
  });

  it("aviso da volta do provedor aparece no cartão", () => {
    render(
      <CadastroPainel
        initial={pendente}
        email="pessoa@example.invalid"
        methods={{
          ...methods,
          linkable: [],
          pendingLink: {
            provider: "google",
            label: "Google",
            email: "nova@gmail.com",
          },
        }}
        notice="Confira e confirme o novo acesso abaixo."
      />,
    );
    expect(
      screen.getByText("Confira e confirme o novo acesso abaixo."),
    ).toBeTruthy();
  });
});
