/**
 * Provedor Ollama — análise por IA executada localmente, custo zero.
 *
 * Usa `format: "json"` da API do Ollama, que restringe a decodificação a JSON
 * sintaticamente válido. Isso resolve a forma, não o conteúdo: o modelo ainda
 * pode devolver chave faltando ou prioridade em inglês, por isso a saída passa
 * obrigatoriamente por `normalizarAnalise`.
 *
 * `temperature: 0` porque análise comercial não se beneficia de criatividade —
 * queremos que a mesma empresa produza sempre a mesma leitura.
 *
 * Latência medida com qwen2.5-coder:7b: ~60-70s por empresa. Este provedor
 * NÃO deve ser chamado dentro do ciclo de request; é feito para a fila de
 * processamento assíncrono.
 */

import type { EmpresaAvaliavel } from "../types";
import {
  type AnaliseIA,
  type ProvedorAnalise,
  montarPrompt,
  normalizarAnalise,
} from "./provider";

const HOST_PADRAO = "http://localhost:11434";
const MODELO_PADRAO = "qwen2.5-coder:7b";
/** Timeout generoso: 7B em CPU passa de um minuto com folga. */
const TIMEOUT_MS = 180_000;

export interface OpcoesOllama {
  host?: string;
  modelo?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface RespostaOllama {
  response?: string;
}

export class OllamaProvider implements ProvedorAnalise {
  readonly id = "ollama";
  readonly nome = "Ollama (local)";
  readonly modelo: string;
  /** Execução local: nenhum custo por análise. */
  readonly custoCentavos = 0;

  private readonly host: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opcoes: OpcoesOllama = {}) {
    this.host = (opcoes.host ?? process.env.OLLAMA_HOST ?? HOST_PADRAO).replace(
      /\/$/,
      "",
    );
    this.modelo = opcoes.modelo ?? process.env.OLLAMA_MODEL ?? MODELO_PADRAO;
    this.fetchImpl = opcoes.fetchImpl ?? fetch;
    this.timeoutMs = opcoes.timeoutMs ?? TIMEOUT_MS;
  }

  /**
   * Local e sem chave: considera-se configurado se há host definido. A
   * disponibilidade real só se sabe na chamada — daí a mensagem de erro
   * apontar o serviço.
   */
  estaConfigurado(): boolean {
    return this.host.length > 0;
  }

  async analisar(empresa: EmpresaAvaliavel): Promise<AnaliseIA> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resposta = await this.fetchImpl(`${this.host}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.modelo,
          prompt: montarPrompt(empresa),
          format: "json",
          stream: false,
          options: { temperature: 0 },
        }),
      });

      if (!resposta.ok) {
        throw new Error(
          `Ollama respondeu ${resposta.status}. Confirme que o serviço está ativo em ${this.host} e que o modelo "${this.modelo}" foi baixado.`,
        );
      }

      const dados = (await resposta.json()) as RespostaOllama;
      if (!dados.response) {
        throw new Error("Ollama devolveu resposta vazia.");
      }

      let bruto: unknown;
      try {
        bruto = JSON.parse(dados.response);
      } catch {
        // format:"json" deveria impedir isso, mas o modelo pode truncar ao
        // atingir o limite de contexto.
        throw new Error(
          "Ollama devolveu conteúdo que não é JSON válido — provavelmente a resposta foi truncada.",
        );
      }

      return normalizarAnalise(bruto);
    } catch (erro) {
      if (erro instanceof Error && erro.name === "AbortError") {
        throw new Error(
          `Análise excedeu ${Math.round(this.timeoutMs / 1000)}s no Ollama. Considere um modelo menor ou processar em lote menor.`,
        );
      }
      throw erro;
    } finally {
      clearTimeout(timer);
    }
  }
}
