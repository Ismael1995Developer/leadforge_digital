import { describe, expect, it } from "vitest";
import { coletarPacoteDeploy, coletarPacoteMerge } from "./gh-coleta.mjs";

// Montagem dos pacotes dos portões com a API do GitHub simulada: nenhuma
// chamada real, só o contrato entre a coleta e os verificadores.
const REPO = "dono/leadforge";
const SHA = "a".repeat(40);
const HEAD = "c".repeat(40);
const ARVORE_MAIN = "d".repeat(40);
const ARVORE_HEAD = "e".repeat(40);
const RUNS = { total_count: 1, workflow_runs: [{ id: 1 }] };

type Chamada = { caminho: string; params: Record<string, string> };

/** API simulada: responde por caminho e registra o que foi pedido. */
function apiFalsa(respostas: Record<string, unknown>) {
  const chamadas: Chamada[] = [];
  const api = (caminho: string, params: Record<string, string> = {}) => {
    chamadas.push({ caminho, params });
    if (!(caminho in respostas)) throw new Error(`não simulado: ${caminho}`);
    return respostas[caminho];
  };
  return { api, chamadas };
}

describe("coletarPacoteDeploy", () => {
  it("monta árvore da main, CI manual e, por PR mesclado, árvore e CI do commit de cabeça", () => {
    const { api, chamadas } = apiFalsa({
      [`repos/${REPO}/git/commits/${SHA}`]: { tree: { sha: ARVORE_MAIN } },
      [`repos/${REPO}/git/commits/${HEAD}`]: { tree: { sha: ARVORE_HEAD } },
      [`repos/${REPO}/actions/workflows/ci.yml/runs`]: RUNS,
      [`repos/${REPO}/commits/${SHA}/pulls`]: [
        {
          number: 7,
          merged_at: "2026-11-17T10:00:00Z",
          merge_commit_sha: SHA,
          base: { ref: "main" },
          head: { sha: HEAD, repo: { full_name: REPO } },
        },
        // não mesclado: fica de fora
        { number: 8, merged_at: null, head: { sha: OUTRO(), repo: null } },
      ],
    });
    const pacote = coletarPacoteDeploy({ repo: REPO, sha: SHA }, api);
    expect(pacote.arvoreMain).toBe(ARVORE_MAIN);
    expect(pacote.manual).toEqual(RUNS);
    expect(pacote.pulls).toEqual([
      {
        number: 7,
        baseRef: "main",
        mergeCommitSha: SHA,
        headSha: HEAD,
        headRepo: REPO,
        treeHead: ARVORE_HEAD,
        runs: RUNS,
      },
    ]);
    // os filtros do CI vão no servidor: manual na main e push no commit de cabeça
    const filtros = chamadas
      .filter((c) => c.caminho.endsWith("/ci.yml/runs"))
      .map((c) => c.params);
    expect(filtros).toContainEqual({
      head_sha: SHA,
      event: "workflow_dispatch",
      branch: "main",
      per_page: "100",
    });
    expect(filtros).toContainEqual({
      head_sha: HEAD,
      event: "push",
      per_page: "100",
    });
  });

  it("PR de fork sai com headRepo nulo e PR com commit de cabeça inválido nem consulta o CI", () => {
    const { api, chamadas } = apiFalsa({
      [`repos/${REPO}/git/commits/${SHA}`]: { tree: { sha: ARVORE_MAIN } },
      [`repos/${REPO}/git/commits/${HEAD}`]: { tree: { sha: ARVORE_HEAD } },
      [`repos/${REPO}/actions/workflows/ci.yml/runs`]: RUNS,
      [`repos/${REPO}/commits/${SHA}/pulls`]: [
        {
          number: 1,
          merged_at: "x",
          merge_commit_sha: SHA,
          base: { ref: "main" },
          head: { sha: HEAD, repo: null },
        },
        {
          number: 2,
          merged_at: "x",
          merge_commit_sha: SHA,
          base: { ref: "main" },
          head: { sha: "abc", repo: { full_name: REPO } },
        },
      ],
    });
    const { pulls } = coletarPacoteDeploy({ repo: REPO, sha: SHA }, api);
    expect(pulls[0]).toMatchObject({ number: 1, headRepo: null });
    expect(pulls[1]).toMatchObject({
      number: 2,
      headSha: "abc",
      treeHead: null,
      runs: null,
    });
    expect(chamadas.some((c) => c.caminho.endsWith("/abc"))).toBe(false);
  });

  it("sem PR associado (push direto): só a rota manual", () => {
    const { api } = apiFalsa({
      [`repos/${REPO}/git/commits/${SHA}`]: { tree: { sha: ARVORE_MAIN } },
      [`repos/${REPO}/actions/workflows/ci.yml/runs`]: RUNS,
      [`repos/${REPO}/commits/${SHA}/pulls`]: [],
    });
    expect(coletarPacoteDeploy({ repo: REPO, sha: SHA }, api).pulls).toEqual(
      [],
    );
  });

  it("erro da API propaga (o portão falha fechado)", () => {
    const { api } = apiFalsa({});
    expect(() => coletarPacoteDeploy({ repo: REPO, sha: SHA }, api)).toThrow(
      /não simulado/,
    );
  });
});

describe("coletarPacoteMerge", () => {
  const pr = { number: 591, state: "OPEN", headRefOid: HEAD };

  it("junta PR, quantos commits atrás da main e o CI por push do commit de cabeça", () => {
    const { api, chamadas } = apiFalsa({
      [`repos/${REPO}/compare/main...${HEAD}`]: { behind_by: 0 },
      [`repos/${REPO}/actions/workflows/ci.yml/runs`]: RUNS,
    });
    const pacote = coletarPacoteMerge(
      { repo: REPO, numero: "591" },
      api,
      () => pr,
    );
    expect(pacote).toEqual({ repo: REPO, pr, behindBy: 0, runs: RUNS });
    expect(chamadas[1].params).toEqual({
      head_sha: HEAD,
      event: "push",
      per_page: "100",
    });
  });

  it("commit de cabeça inválido não consulta nada", () => {
    const { api, chamadas } = apiFalsa({});
    const pacote = coletarPacoteMerge({ repo: REPO, numero: "1" }, api, () => ({
      headRefOid: "abc",
    }));
    expect(pacote.behindBy).toBeNull();
    expect(pacote.runs).toBeNull();
    expect(chamadas).toHaveLength(0);
  });
});

function OUTRO() {
  return "b".repeat(40);
}
