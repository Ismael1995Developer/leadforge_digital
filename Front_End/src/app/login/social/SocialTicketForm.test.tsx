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

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const authMock = vi.hoisted(() => ({ signIn: vi.fn(), getSession: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("next-auth/react", () => authMock);

import { SocialTicketForm } from "./SocialTicketForm";

beforeEach(() => {
  nav.push.mockReset();
  nav.refresh.mockReset();
  authMock.signIn.mockReset();
  authMock.getSession.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}")),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("076.4 /login/social — código exigido durante a tentativa", () => {
  it("recusa relê o estado; se o código passou a ser exigido, explica e mostra o campo (sem 'incorreto')", async () => {
    authMock.signIn.mockResolvedValue({ error: "CredentialsSignin" });
    const { rerender } = render(<SocialTicketForm valid needsCode={false} />);
    expect(screen.queryByLabelText(/Código de verificação/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(authMock.signIn).toHaveBeenCalledWith(
      "social-ticket",
      expect.objectContaining({ token: undefined, redirect: false }),
    );

    // O servidor recalcula: agora o código é exigido.
    rerender(<SocialTicketForm valid needsCode />);
    expect(
      await screen.findByLabelText(/Código de verificação/),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      /Por segurança, informe o código/,
    );
    expect(screen.queryByRole("alert")).toBeNull();

    // Sem código, nem tenta: o servidor recusaria.
    authMock.signIn.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Informe o código",
    );
    expect(authMock.signIn).not.toHaveBeenCalled();

    // Com o código, envia e entra.
    authMock.signIn.mockResolvedValue({ error: undefined });
    authMock.getSession.mockResolvedValue({ user: { id: "u1" } });
    fireEvent.change(screen.getByLabelText(/Código de verificação/), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/dashboard"));
    expect(authMock.signIn).toHaveBeenLastCalledWith(
      "social-ticket",
      expect.objectContaining({ token: "123456" }),
    );
  });

  it("recusa que não muda a exigência continua como erro", async () => {
    authMock.signIn.mockResolvedValue({ error: "CredentialsSignin" });
    render(<SocialTicketForm valid needsCode />);
    fireEvent.change(screen.getByLabelText(/Código de verificação/), {
      target: { value: "000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível concluir",
    );
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("ticket que deixou de valer depois da recusa mostra 'expirou'", async () => {
    const { rerender } = render(<SocialTicketForm valid needsCode={false} />);
    rerender(<SocialTicketForm valid={false} needsCode={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("expirou");
    expect(screen.queryByRole("button", { name: "Continuar" })).toBeNull();
  });
});
