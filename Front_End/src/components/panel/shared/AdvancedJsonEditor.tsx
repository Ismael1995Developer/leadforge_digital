"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { ClipboardCopy, Wand2, CheckCircle2 } from "lucide-react";
import type { z } from "zod";
import { Modal } from "@frontend/components/panel/Modal";
import { TemplateVariablePicker } from "@frontend/components/panel/shared/TemplateVariablePicker";
import { TemplateVariablePreview } from "@frontend/components/panel/shared/TemplateVariablePreview";
import type { VariableCategory } from "@backend/lib/templates/registry";

/** 100 KB — limite inicial coerente com o tamanho real dos modelos hoje
 *  (o maior, MeetingTemplate, tem no máximo 50 perguntas + 100 itens, bem
 *  abaixo disso). Rejeitado ANTES de qualquer JSON.parse. */
const MAX_JSON_BYTES = 100 * 1024;

/** Chaves nunca aceitas em nenhum nível do JSON — defesa em profundidade
 *  contra prototype pollution. `JSON.parse` sozinho já não é explorável
 *  (a chave "__proto__" vira uma propriedade própria comum, não o setter),
 *  e nenhum código deste componente ou dos schemas Zod alvo faz merge por
 *  atribuição indexada (`obj[key] = ...`) que reativaria o risco — mas a
 *  checagem explícita é barata e o pedido original exige o bloqueio. */
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function assertNoDangerousKeys(value: unknown, path = ""): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoDangerousKeys(item, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(key)) {
        throw new Error(
          `Chave não permitida "${key}"${path ? ` em ${path}` : ""}.`,
        );
      }
      assertNoDangerousKeys(
        (value as Record<string, unknown>)[key],
        path ? `${path}.${key}` : key,
      );
    }
  }
}

/** `path` de um ZodIssue → "items[2].text" (índice numérico em colchetes,
 *  igual ao formato de erro pedido — nunca "items.2.text"). */
function formatIssuePath(path: (string | number | symbol)[]): string {
  return path.reduce<string>((acc, seg) => {
    if (typeof seg === "number") return `${acc}[${seg}]`;
    return acc ? `${acc}.${String(seg)}` : String(seg);
  }, "");
}

function friendlyZodErrors(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = formatIssuePath(issue.path as (string | number)[]);
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

interface AdvancedJsonEditorProps<T> {
  /** Título do Modal — default genérico. */
  title?: string;
  /** Estado atual (já no formato de domínio, o mesmo que vai pro schema) —
   *  vira o JSON inicial do textarea ao abrir. */
  value: T;
  /** Schema Zod ESPECÍFICO deste tipo de modelo (nunca um schema universal —
   *  cada chamador passa o seu, ver lib/checklist-templates/validation.ts,
   *  lib/reunioes/validation.ts etc). */
  schema: z.ZodType<T>;
  /** Exemplo opcional pra popular o textarea (botão "Usar exemplo") — útil
   *  ao criar um modelo do zero, pra mostrar o formato esperado. */
  example?: T;
  /** JSON válido (já parseado pelo schema) — o chamador decide o que fazer
   *  com ele (atualizar o estado do formulário visual). NUNCA salva sozinho:
   *  salvar continua sendo a ação explícita de sempre ("Salvar modelo"). */
  onApply: (data: T) => void;
  onClose: () => void;
  /** Opcional — categorias de variáveis dinâmicas disponíveis pra este tipo
   *  de template (§3: contexto parcial). Ausente/vazio = nenhum seletor de
   *  variável aparece, comportamento idêntico a antes desta prop existir. */
  variableCategories?: VariableCategory[];
}

/**
 * Editor avançado de JSON — genérico, reutilizável por qualquer tipo de
 * modelo/template que já tenha um schema Zod. Não é uma fonte de dados
 * paralela: o fluxo é sempre JSON → JSON.parse → o MESMO schema Zod do tipo
 * → `onApply` devolve pro chamador aplicar no estado do formulário visual
 * de sempre. Nunca executa nada do conteúdo do JSON (sem eval/Function,
 * sem interpretar `type`/campos como código) — é sempre dado declarativo
 * passando por `JSON.parse` + validação de schema, nunca mais que isso.
 */
export function AdvancedJsonEditor<T>({
  title = "Edição avançada (JSON)",
  value,
  schema,
  example,
  onApply,
  onClose,
  variableCategories,
}: AdvancedJsonEditorProps<T>) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [errors, setErrors] = useState<string[] | null>(null);
  const [validated, setValidated] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  /** Mesma limpeza de estado (erros/validado) da digitação livre — usada
   *  também pela inserção de variável no cursor, pra não deixar erro/✓ de
   *  uma validação anterior "grudado" num texto que já mudou. */
  function updateText(next: string) {
    setText(next);
    setErrors(null);
    setValidated(false);
  }

  function sizeError(candidate: string): string | null {
    const bytes = new TextEncoder().encode(candidate).length;
    if (bytes > MAX_JSON_BYTES) {
      return `JSON grande demais (${(bytes / 1024).toFixed(1)} KB — limite de ${MAX_JSON_BYTES / 1024} KB).`;
    }
    return null;
  }

  /** JSON.parse + checagem de chaves perigosas + schema.safeParse — o ÚNICO
   *  caminho de validação, reusado por Validar/Aplicar/Formatar. Nunca
   *  `eval`/`Function`, só `JSON.parse` (dado declarativo, sem execução). */
  function parseAndValidate(): { data: T } | { errors: string[] } {
    const oversized = sizeError(text);
    if (oversized) return { errors: [oversized] };

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      return { errors: [`JSON inválido: ${detail}`] };
    }

    try {
      assertNoDangerousKeys(raw);
    } catch (e) {
      return { errors: [e instanceof Error ? e.message : "JSON inválido."] };
    }

    const parsed = schema.safeParse(raw);
    if (!parsed.success) return { errors: friendlyZodErrors(parsed.error) };
    return { data: parsed.data };
  }

  function handleFormat() {
    const result = parseAndValidate();
    if ("errors" in result) {
      // Formatar não exige schema válido, só JSON sintaticamente correto —
      // tenta reformatar mesmo se o schema reprovar, mas nunca se o
      // JSON.parse falhar (não há o que reformatar).
      try {
        const oversized = sizeError(text);
        if (oversized) {
          setErrors([oversized]);
          return;
        }
        const raw = JSON.parse(text);
        setText(JSON.stringify(raw, null, 2));
        setErrors(null);
      } catch (e) {
        setErrors([e instanceof Error ? e.message : "JSON inválido."]);
      }
      setValidated(false);
      return;
    }
    setText(JSON.stringify(result.data, null, 2));
    setErrors(null);
    setValidated(false);
  }

  function handleValidate() {
    const result = parseAndValidate();
    if ("errors" in result) {
      setErrors(result.errors);
      setValidated(false);
      return;
    }
    setErrors(null);
    setValidated(true);
  }

  function handleApply() {
    const result = parseAndValidate();
    if ("errors" in result) {
      setErrors(result.errors);
      setValidated(false);
      return;
    }
    onApply(result.data);
    onClose();
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("JSON copiado.");
    } catch {
      toast.error("Não foi possível copiar.");
    }
  }

  function handleUseExample() {
    if (example === undefined) return;
    setText(JSON.stringify(example, null, 2));
    setErrors(null);
    setValidated(false);
  }

  const btnCls =
    "inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white";

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03]"
          >
            Aplicar
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-navy-100/50">
          Edite o modelo diretamente em JSON. Nada é salvo automaticamente —
          &ldquo;Aplicar&rdquo; só atualiza o formulário visual; salvar continua
          sendo uma ação separada.
        </p>

        {/* Área de ferramentas — sempre acima do textarea (nunca depois de
         *  um JSON grande), pra nunca ficar escondida no fim do conteúdo. */}
        <div className="flex flex-wrap items-center gap-2">
          {variableCategories !== undefined && (
            <>
              <TemplateVariablePicker
                categories={variableCategories}
                inputRef={textareaRef}
                value={text}
                onChange={updateText}
              />
              <TemplateVariablePreview
                text={text}
                categories={variableCategories}
              />
            </>
          )}
          <button type="button" onClick={handleFormat} className={btnCls}>
            <Wand2 className="h-3.5 w-3.5" />
            Formatar JSON
          </button>
          <button type="button" onClick={handleValidate} className={btnCls}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            Validar
          </button>
          <button type="button" onClick={handleCopy} className={btnCls}>
            <ClipboardCopy className="h-3.5 w-3.5" />
            Copiar JSON atual
          </button>
          {example !== undefined && (
            <button type="button" onClick={handleUseExample} className={btnCls}>
              Usar exemplo
            </button>
          )}
        </div>

        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => updateText(e.target.value)}
          spellCheck={false}
          rows={16}
          className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 font-mono text-xs text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none"
        />

        {errors && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3">
            <ul className="space-y-1 text-xs text-red-300">
              {errors.map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </div>
        )}
        {validated && !errors && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            JSON válido.
          </p>
        )}
      </div>
    </Modal>
  );
}
