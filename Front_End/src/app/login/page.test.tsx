/**
 * /login com sessão já aberta (aba nova, "Entrar" do site) vai direto ao
 * painel — antes mostrava o formulário e parecia que a sessão tinha caído.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth, redirect } = vi.hoisted(() => ({
  auth: vi.fn(),
  redirect: vi.fn((url: string) => {
    // O `redirect` real interrompe a renderização lançando exceção.
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("next/navigation", () => ({ redirect }));
// O formulário é client component (next-auth/react, Turnstile): fora daqui.
vi.mock("./LoginForm", () => ({ LoginForm: () => null }));

import LoginPage from "./page";
import { LoginForm } from "./LoginForm";

beforeEach(() => {
  auth.mockReset();
  redirect.mockClear();
});

describe("página /login", () => {
  it("com sessão válida, manda para o painel em vez de pedir login de novo", async () => {
    auth.mockResolvedValue({ user: { id: "u1" } });
    await expect(
      LoginPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("conta do cadastro Free vai para a área dela, não para o painel da agência", async () => {
    auth.mockResolvedValue({ user: { id: "u1", saasSignup: true } });
    await expect(
      LoginPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/cadastro/painel");
    expect(redirect).toHaveBeenCalledWith("/cadastro/painel");
  });

  it("sem sessão (ou revogada/vencida — auth() devolve null), mostra o formulário", async () => {
    auth.mockResolvedValue(null);
    const page = await LoginPage({ searchParams: Promise.resolve({}) });
    expect(redirect).not.toHaveBeenCalled();
    expect(page.type).toBe(LoginForm);
  });

  it("?produto=flow troca só a marca do formulário; outro valor é ignorado", async () => {
    auth.mockResolvedValue(null);
    const flow = await LoginPage({
      searchParams: Promise.resolve({ produto: "flow" }),
    });
    expect(flow.props.produto).toBe("flow");
    const outro = await LoginPage({
      searchParams: Promise.resolve({ produto: "qualquer" }),
    });
    expect(outro.props.produto).toBeUndefined();
  });

  it("076.4: aviso do login social só em lista fechada; erro do Auth.js vira o genérico sem repetir o valor", async () => {
    auth.mockResolvedValue(null);
    const ok = await LoginPage({
      searchParams: Promise.resolve({ social: "sem-conta" }),
    });
    expect(ok.props.notice).toMatch(/Não encontramos uma conta/);
    const forged = await LoginPage({
      searchParams: Promise.resolve({ social: "<script>x</script>" }),
    });
    expect(forged.props.notice).toBeNull();
    const authError = await LoginPage({
      searchParams: Promise.resolve({ error: "<b>Configuration</b>" }),
    });
    expect(authError.props.notice).toMatch(/Não foi possível entrar/);
    expect(JSON.stringify(authError.props)).not.toContain("Configuration");
    const none = await LoginPage({ searchParams: Promise.resolve({}) });
    expect(none.props.notice).toBeNull();
  });
});
