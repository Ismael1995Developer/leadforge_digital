import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

const CHAVE = "chave-de-teste-nao-real";

function req(key: string | null, headerName = "x-n8n-key") {
  const headers = new Headers();
  if (key !== null) headers.set(headerName, key);
  return new NextRequest("http://localhost/api/internal/n8n/health", {
    headers,
  });
}

describe("GET /api/internal/n8n/health", () => {
  beforeEach(() => {
    // O 503 loga no servidor de propósito; silencia pra não poluir o relatório.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("200 com a chave correta, no envelope que a workflow LF 00 lê", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    const res = await GET(req(CHAVE));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.service).toBe("leadforge");
    expect(body.status).toBe("ok");
    expect(typeof body.version).toBe("string");
    expect(body.version.length).toBeGreaterThan(0);
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
  });

  it("401 genérico sem o header", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    const res = await GET(req(null));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      success: false,
      error: "UNAUTHORIZED",
      message: "Credencial interna inválida",
    });
  });

  it("401 com chave incorreta do mesmo comprimento", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    const errada = `${CHAVE.slice(0, -1)}X`;
    expect(errada).toHaveLength(CHAVE.length);

    const res = await GET(req(errada));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("UNAUTHORIZED");
  });

  it("401 com chave de comprimento diferente (sem estourar em 500)", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    for (const errada of ["x", `${CHAVE}-sufixo-bem-mais-longo`]) {
      const res = await GET(req(errada));
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("UNAUTHORIZED");
    }
  });

  it("a resposta 401 é idêntica para header ausente e para chave errada", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    const semHeader = await (await GET(req(null))).json();
    const chaveErrada = await (await GET(req("outra-coisa"))).json();
    expect(semHeader).toEqual(chaveErrada);
  });

  it("503 quando LEADFORGE_N8N_API_KEY não está configurada", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    const res = await GET(req(CHAVE));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      success: false,
      error: "SERVICE_NOT_CONFIGURED",
      message: "Integração interna indisponível",
    });
  });

  it("nunca devolve a chave nem outras variáveis de ambiente", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    vi.stubEnv("LEADFORGE_N8N_DISPATCH_SECRET", "outro-segredo-de-teste");

    for (const res of [await GET(req(CHAVE)), await GET(req("errada"))]) {
      const texto = await res.text();
      expect(texto).not.toContain(CHAVE);
      expect(texto).not.toContain("outro-segredo-de-teste");
      expect(texto).not.toContain("LEADFORGE_N8N_API_KEY");
      expect(texto).not.toContain("DATABASE_URL");
    }
  });

  it("o log do 503 não contém segredo algum", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    await GET(req("chave-enviada-pelo-n8n"));

    const logado = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logado).not.toContain("chave-enviada-pelo-n8n");
    expect(logado).toContain("[internal/n8n/health]");
  });

  it("responde sempre com no-store e nosniff, inclusive nos erros", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    const respostas = [await GET(req(CHAVE)), await GET(req(null))];
    vi.stubEnv("LEADFORGE_N8N_API_KEY", "");
    respostas.push(await GET(req(CHAVE)));

    for (const res of respostas) {
      expect(res.headers.get("cache-control")).toBe(
        "no-store, no-cache, must-revalidate",
      );
      expect(res.headers.get("pragma")).toBe("no-cache");
      expect(res.headers.get("expires")).toBe("0");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("aceita o header independentemente da capitalização", async () => {
    vi.stubEnv("LEADFORGE_N8N_API_KEY", CHAVE);
    for (const nome of ["X-N8N-Key", "x-n8n-key", "X-N8N-KEY"]) {
      const res = await GET(req(CHAVE, nome));
      expect(res.status).toBe(200);
    }
  });

  it("não importa o Prisma — a sonda não toca no banco", async () => {
    // Se alguém adicionar uma consulta aqui, este teste cai junto com a
    // premissa documentada no cabeçalho da rota.
    const fonte = await import("node:fs/promises").then((fs) =>
      fs.readFile(new URL("./route.ts", import.meta.url), "utf8"),
    );
    expect(fonte).not.toContain("@backend/lib/prisma");
  });
});
