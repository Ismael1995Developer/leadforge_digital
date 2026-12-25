// @vitest-environment jsdom
/**
 * Telas `/flow` (Feature-017.6): estados e ações de cada uma, com o `fetch`
 * simulado por rota. O servidor decide; a tela só mostra o que ele devolve.
 */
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

vi.mock("next/navigation", () => ({ usePathname: () => "/flow/crm" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));

import { PlanNotice } from "@/components/panel/shared/PlanNotice";
import { FlowArquivos } from "./FlowArquivos";
import { FlowContatos } from "./FlowContatos";
import { FlowCrm } from "./FlowCrm";
import { FlowEquipe } from "./FlowEquipe";
import { FlowHome } from "./FlowHome";
import { FlowPlano } from "./FlowPlano";
import { FlowShell } from "./FlowShell";
import { FlowTarefas } from "./FlowTarefas";

type Handler = (
  url: string,
  init?: RequestInit,
) => { status?: number; body: unknown } | undefined;
let handlers: Handler[] = [];
const chamadas: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  handlers = [];
  chamadas.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push({ url, init });
      for (const h of handlers) {
        const r = h(url, init);
        if (r) {
          const status = r.status ?? 200;
          return {
            ok: status < 400,
            status,
            json: async () => r.body,
          } as Response;
        }
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: "Rota não simulada" }),
      } as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const rota =
  (
    metodo: string,
    caminho: string,
    resposta: { status?: number; body: unknown },
  ): Handler =>
  (url, init) =>
    (init?.method ?? "GET") === metodo && url.split("?")[0] === caminho
      ? resposta
      : undefined;

const modulo = (key: string, state: string, limits: object[] = []) => ({
  key,
  label:
    key === "flow.crm"
      ? "CRM, equipe e arquivos"
      : key === "flow.projetos"
        ? "Tarefas"
        : "Outro",
  state,
  limits,
});

function conta(
  over: Partial<{
    isOwner: boolean;
    crm: string;
    projetos: string;
    limits: object[];
  }> = {},
) {
  return {
    account: {
      organizationName: "Oficina Silva",
      isOwner: over.isOwner ?? true,
      canManageTeam: over.isOwner ?? true,
      promotion: { applies: true, endsAt: "2026-12-31T12:00:00.000Z" },
      modules: [
        modulo(
          "flow.crm",
          over.crm ?? "active",
          over.limits ?? [
            {
              metric: "openDeals",
              label: "Negócios abertos",
              unit: null,
              limit: 10,
              used: 4,
            },
            {
              metric: "users",
              label: "Membros",
              unit: null,
              limit: 1,
              used: 1,
            },
            {
              metric: "storageMb",
              label: "Armazenamento",
              unit: "MB",
              limit: 100,
              used: 12,
            },
          ],
        ),
        modulo("flow.projetos", over.projetos ?? "active"),
        modulo("flow.whatsapp", "planned"),
      ],
    },
  };
}

const contaRota = (over?: Parameters<typeof conta>[0]) =>
  rota("GET", "/api/flow/conta", { body: conta(over) });

describe("PlanNotice", () => {
  it("distingue limite, só leitura, sem permissão e erro; nada sem erro", () => {
    const { rerender, container } = render(<PlanNotice error={null} />);
    expect(container).toBeEmptyDOMElement();
    for (const [e, kind] of [
      [{ status: 409, code: "PLAN_LIMIT", message: "m" }, "limit"],
      [{ status: 409, code: "PLAN_READ_ONLY", message: "m" }, "read_only"],
      [{ status: 403, code: null, message: "m" }, "forbidden"],
      [{ status: 500, code: null, message: "m" }, "error"],
    ] as const) {
      rerender(<PlanNotice error={e} />);
      expect(screen.getByRole("alert")).toHaveAttribute("data-kind", kind);
    }
  });
});

describe("FlowShell", () => {
  it("marca a área atual e mostra a organização", () => {
    render(
      <FlowShell
        organizationName="Oficina Silva"
        nav={[
          { href: "/flow", label: "Início" },
          { href: "/flow/crm", label: "CRM" },
        ]}
      >
        <p>conteúdo</p>
      </FlowShell>,
    );
    expect(screen.getByText("Oficina Silva")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CRM" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Início" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(
      screen.getByRole("navigation", { name: "Áreas do Flow" }),
    ).toBeInTheDocument();
  });
});

describe("Início e Plano", () => {
  it("Início mostra o uso medido pelo servidor, sem preço", async () => {
    handlers.push(contaRota());
    render(<FlowHome />);
    expect(screen.getByRole("status")).toHaveTextContent("Carregando");
    expect(await screen.findByText("4 de 10")).toBeInTheDocument();
    expect(screen.getByText("12 de 100 MB")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/R\$|preço|price/i);
    // Módulo planejado não aparece no início.
    expect(screen.queryByText("Outro")).not.toBeInTheDocument();
  });

  it("Início: erro de rede mostra aviso e tenta de novo", async () => {
    handlers.push(
      rota("GET", "/api/flow/conta", { status: 500, body: { error: "Falha" } }),
    );
    render(<FlowHome />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Falha");
    handlers.length = 0;
    handlers.push(contaRota());
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("4 de 10")).toBeInTheDocument();
  });

  it("Início: 403 mostra o aviso e não oferece nova tentativa", async () => {
    handlers.push(
      rota("GET", "/api/flow/conta", {
        status: 403,
        body: { error: "Esta área é do cliente SaaS." },
      }),
    );
    render(<FlowHome />);
    expect(await screen.findByRole("alert")).toHaveAttribute(
      "data-kind",
      "forbidden",
    );
    expect(
      screen.queryByRole("button", { name: "Tentar de novo" }),
    ).not.toBeInTheDocument();
  });

  it("Plano mostra estados, fim da promoção e a barra no limite em vermelho", async () => {
    handlers.push(
      rota("GET", "/api/flow/conta", {
        body: conta({
          limits: [
            {
              metric: "users",
              label: "Membros",
              unit: null,
              limit: 1,
              used: 1,
            },
          ],
          projetos: "read_only",
        }),
      }),
    );
    render(<FlowPlano />);
    expect(await screen.findByText("Plano")).toBeInTheDocument();
    expect(screen.getByText(/31 de dezembro de 2026/)).toBeInTheDocument();
    expect(screen.getByText("Só consulta")).toBeInTheDocument();
    expect(screen.getByText("Planejado")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Membros" }),
    ).toHaveAttribute("aria-valuetext", "1 de 1");
    // O bloco de assinatura carrega a oferta por fetch próprio: espera.
    expect(
      await screen.findByText("Assinatura ainda não disponível."),
    ).toBeInTheDocument();
  });
});

describe("CRM", () => {
  const board = {
    pipeline: { id: "p1", name: "Prospecção" },
    stages: [
      {
        id: "s1",
        name: "Novo Lead",
        color: null,
        category: "NEW_LEAD",
        deals: [
          { id: "d1", title: "Orçamento X", stageId: "s1", contactName: "Ana" },
        ],
      },
      { id: "s2", name: "Perdido", color: null, category: "LOST", deals: [] },
    ],
  };

  it("lista o quadro, cria e recarrega; limite do plano vira aviso", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/crm/negocios", { body: board }),
    );
    handlers.push(
      rota("POST", "/api/painel/crm/negocios", {
        status: 409,
        body: {
          error: "Você atingiu o limite do seu plano.",
          code: "PLAN_LIMIT",
        },
      }),
    );
    render(<FlowCrm />);
    expect(await screen.findByText("Orçamento X")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Novo negócio"), {
      target: { value: "Outro negócio" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Criar" }));
    expect(await screen.findByRole("alert")).toHaveAttribute(
      "data-kind",
      "limit",
    );
    expect(chamadas.find((c) => c.init?.method === "POST")?.init?.body).toBe(
      JSON.stringify({ title: "Outro negócio" }),
    );
  });

  it("mover para perdido pede o motivo e só então envia", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/crm/negocios", { body: board }),
    );
    handlers.push(
      rota("PATCH", "/api/painel/crm/negocios/d1/mover", {
        body: { deal: {} },
      }),
    );
    render(<FlowCrm />);
    const select = await screen.findByLabelText("Mover Orçamento X para");
    fireEvent.change(select, { target: { value: "s2" } });
    expect(chamadas.some((c) => c.init?.method === "PATCH")).toBe(false);
    fireEvent.change(screen.getByLabelText("Motivo da perda"), {
      target: { value: "Sem orçamento" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Marcar como perdido" }),
    );
    await waitFor(() =>
      expect(chamadas.some((c) => c.init?.method === "PATCH")).toBe(true),
    );
    expect(chamadas.find((c) => c.init?.method === "PATCH")?.init?.body).toBe(
      JSON.stringify({ stageId: "s2", lossReason: "Sem orçamento" }),
    );
  });

  it("plano em só leitura: avisa e desabilita criar e mover", async () => {
    handlers.push(
      contaRota({ crm: "read_only" }),
      rota("GET", "/api/painel/crm/negocios", { body: board }),
    );
    render(<FlowCrm />);
    expect(await screen.findByText("Orçamento X")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText("Novo negócio")).toBeDisabled(),
    );
    expect(screen.getByLabelText("Mover Orçamento X para")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveAttribute("data-kind", "read_only");
  });

  it("sem negócios mostra o estado vazio", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/crm/negocios", {
        body: {
          ...board,
          stages: board.stages.map((s) => ({ ...s, deals: [] })),
        },
      }),
    );
    render(<FlowCrm />);
    expect(await screen.findByText("Nenhum negócio ainda")).toBeInTheDocument();
  });

  it("excluir pede confirmação e usa DELETE", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/crm/negocios", { body: board }),
    );
    handlers.push(
      rota("DELETE", "/api/painel/crm/negocios/d1", { body: { ok: true } }),
    );
    render(<FlowCrm />);
    await screen.findByText("Orçamento X");
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    expect(chamadas.some((c) => c.init?.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    await waitFor(() =>
      expect(chamadas.some((c) => c.init?.method === "DELETE")).toBe(true),
    );
  });
});

describe("Contatos", () => {
  it("vazio, depois cria; duplicata mostra a lista e permite salvar mesmo assim", async () => {
    let criados = 0;
    handlers.push(
      rota("GET", "/api/painel/crm/contatos", { body: { contacts: [] } }),
    );
    handlers.push((url, init) => {
      if (url !== "/api/painel/crm/contatos" || init?.method !== "POST")
        return undefined;
      const corpo = JSON.parse(String(init.body));
      if (!corpo.force) {
        return {
          status: 409,
          body: {
            error: "Já existe",
            duplicates: [{ id: "c9", name: "Maria", matchedBy: "email" }],
          },
        };
      }
      criados += 1;
      return { status: 201, body: { contact: { id: "c10" } } };
    });
    render(<FlowContatos />);
    expect(await screen.findByText("Nenhum contato ainda")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Maria Souza" },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "maria@x.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar contato" }));
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Maria (mesmo e-mail)");
    fireEvent.click(
      within(alerta).getByRole("button", { name: "Salvar mesmo assim" }),
    );
    await waitFor(() => expect(criados).toBe(1));
  });

  it("busca envia o termo e mostra 'nenhum encontrado'", async () => {
    handlers.push(
      rota("GET", "/api/painel/crm/contatos", { body: { contacts: [] } }),
    );
    render(<FlowContatos />);
    fireEvent.change(await screen.findByLabelText("Buscar"), {
      target: { value: "zzz" },
    });
    expect(
      await screen.findByText("Nenhum contato encontrado"),
    ).toBeInTheDocument();
    expect(chamadas.some((c) => c.url.includes("q=zzz"))).toBe(true);
  });

  it("lista contatos e erro do servidor aparece", async () => {
    handlers.push(
      rota("GET", "/api/painel/crm/contatos", {
        body: {
          contacts: [
            {
              id: "c1",
              name: "Ana",
              email: "ana@x.com",
              phone: null,
              whatsapp: null,
            },
          ],
        },
      }),
    );
    handlers.push(
      rota("DELETE", "/api/painel/crm/contatos/c1", {
        status: 404,
        body: { error: "Contato não encontrado" },
      }),
    );
    render(<FlowContatos />);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Contato não encontrado",
    );
  });
});

describe("Equipe", () => {
  it("titular vê membros, o assento ocupado e cria conta; 409 de plano vira aviso", async () => {
    handlers.push(contaRota());
    handlers.push(
      rota("GET", "/api/painel/equipe/membros", {
        body: {
          members: [
            {
              id: "u1",
              name: "Dono",
              email: "dono@x.com",
              active: true,
              owner: true,
              role: "owner",
            },
            {
              id: "u2",
              name: "Beto",
              email: "beto@x.com",
              active: false,
              owner: false,
              role: "member",
            },
          ],
        },
      }),
    );
    handlers.push(
      rota("GET", "/api/painel/equipe/convites", { body: { invites: [] } }),
    );
    handlers.push(
      rota("POST", "/api/painel/equipe/membros", {
        status: 409,
        body: {
          error: "Você atingiu o limite do seu plano.",
          code: "PLAN_LIMIT",
        },
      }),
    );
    render(<FlowEquipe />);
    expect(await screen.findByText("Dono")).toBeInTheDocument();
    expect(screen.getByText("1 de 1")).toBeInTheDocument();
    expect(screen.getByText("Titular")).toBeInTheDocument();
    expect(screen.getByText("Desligado")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nome"), {
      target: { value: "Novo" },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "novo@x.com" },
    });
    fireEvent.change(screen.getByLabelText("Senha inicial"), {
      target: { value: "senha-forte-1" },
    });
    // O olho alterna o campo e não envia o formulário (nenhum aviso de plano).
    const senha = screen.getByLabelText("Senha inicial");
    expect(senha).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(senha).toHaveAttribute("type", "text");
    expect(senha).toHaveValue("senha-forte-1");
    fireEvent.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(senha).toHaveAttribute("type", "password");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Criar conta do membro" }),
    );
    expect(await screen.findByRole("alert")).toHaveAttribute(
      "data-kind",
      "limit",
    );
    // Titular não ganha botão de desligar a si mesmo.
    expect(
      screen.getAllByRole("button", { name: /Desligar|Religar/ }),
    ).toHaveLength(1);
  });

  it("membro comum só vê os nomes e a explicação", async () => {
    handlers.push(contaRota({ isOwner: false }));
    handlers.push(
      rota("GET", "/api/painel/equipe", {
        body: {
          team: [
            { id: "u1", name: "Dono" },
            { id: "u2", name: "Beto" },
          ],
        },
      }),
    );
    render(<FlowEquipe />);
    expect(
      await screen.findByText(
        "Só o titular ou um administrador gerencia a equipe.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Beto")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Criar conta do membro" }),
    ).not.toBeInTheDocument();
    expect(chamadas.some((c) => c.url.includes("/membros"))).toBe(false);
  });
});

describe("Tarefas", () => {
  const quadro = {
    columns: [
      {
        status: "TODO",
        label: "A fazer",
        tasks: [
          {
            id: "t1",
            title: "Ligar",
            status: "TODO",
            dueDate: "2026-11-20T12:00:00.000Z",
          },
        ],
      },
      { status: "DONE", label: "Concluído", tasks: [] },
    ],
  };

  it("lista por status, move e cria", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/tarefas/itens", { body: quadro }),
    );
    handlers.push(
      rota("PATCH", "/api/painel/tarefas/itens/t1/mover", {
        body: { task: {} },
      }),
    );
    render(<FlowTarefas />);
    expect(await screen.findByText("Ligar")).toBeInTheDocument();
    expect(screen.getByText("Prazo: 20/11/2026")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Mover Ligar para"), {
      target: { value: "DONE" },
    });
    await waitFor(() =>
      expect(chamadas.some((c) => c.init?.method === "PATCH")).toBe(true),
    );
    expect(chamadas.find((c) => c.init?.method === "PATCH")?.init?.body).toBe(
      JSON.stringify({ status: "DONE" }),
    );
  });

  it("módulo só leitura bloqueia criar e mover e avisa", async () => {
    handlers.push(
      contaRota({ projetos: "read_only" }),
      rota("GET", "/api/painel/tarefas/itens", { body: quadro }),
    );
    render(<FlowTarefas />);
    await screen.findByText("Ligar");
    await waitFor(() =>
      expect(screen.getByLabelText("Nova tarefa")).toBeDisabled(),
    );
    expect(screen.getByLabelText("Mover Ligar para")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveAttribute("data-kind", "read_only");
  });

  it("sem tarefas mostra o estado vazio", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/tarefas/itens", {
        body: { columns: [{ status: "TODO", label: "A fazer", tasks: [] }] },
      }),
    );
    render(<FlowTarefas />);
    expect(await screen.findByText("Nenhuma tarefa ainda")).toBeInTheDocument();
  });
});

describe("Arquivos", () => {
  const arquivo = {
    id: "f1",
    title: "nota.pdf",
    fileName: "nota.pdf",
    size: 2048,
    createdAt: "2026-11-11T12:00:00.000Z",
  };

  it("mostra o armazenamento, a lista e o link de download pela rota do núcleo", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/arquivos/itens", { body: { files: [arquivo] } }),
    );
    render(<FlowArquivos />);
    expect(await screen.findByText("nota.pdf")).toBeInTheDocument();
    expect(screen.getByText("12 de 100 MB")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baixar" })).toHaveAttribute(
      "href",
      "/api/painel/arquivos/itens/f1/download",
    );
  });

  it("envio acima do limite do plano volta 409 e vira aviso; envia como multipart", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/arquivos/itens", { body: { files: [] } }),
    );
    handlers.push(
      rota("POST", "/api/painel/arquivos/itens", {
        status: 409,
        body: {
          error: "Você atingiu o limite do seu plano.",
          code: "PLAN_LIMIT",
        },
      }),
    );
    render(<FlowArquivos />);
    expect(await screen.findByText("Nenhum arquivo ainda")).toBeInTheDocument();
    const envio = screen.getByLabelText("Enviar arquivo (até 25 MB)");
    fireEvent.change(envio, {
      target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] },
    });
    expect(await screen.findByRole("alert")).toHaveAttribute(
      "data-kind",
      "limit",
    );
    const post = chamadas.find((c) => c.init?.method === "POST");
    expect(post?.init?.body).toBeInstanceOf(FormData);
    // O navegador define o Content-Type do multipart: a tela não o força.
    expect(post?.init?.headers).toBeUndefined();
  });

  it("arquivo maior que 25 MB nem é enviado", async () => {
    handlers.push(
      contaRota(),
      rota("GET", "/api/painel/arquivos/itens", { body: { files: [] } }),
    );
    render(<FlowArquivos />);
    const envio = await screen.findByLabelText("Enviar arquivo (até 25 MB)");
    const grande = new File(["x"], "grande.bin");
    Object.defineProperty(grande, "size", { value: 26 * 1024 * 1024 });
    fireEvent.change(envio, { target: { files: [grande] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("25 MB");
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
  });
});
