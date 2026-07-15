"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Paperclip, X } from "lucide-react";
import { cn } from "@/utils/utils";
import { maskCpfCnpj, maskPhone } from "@/utils/masks";
import {
  ONBOARDING_SECTIONS,
  type OnboardingQuestion,
} from "@/lib/onboarding/questions";
import type { OnboardingSubmissionDTO } from "@/lib/onboarding/types";

type AnswerValue = string | string[];
type Answers = Record<string, AnswerValue>;
type Files = Partial<Record<"logotipo" | "materiais", File>>;

/** Dados do cliente usados pra pré-preencher a etapa de Identificação. */
export interface OnboardingClientPrefill {
  companyName: string;
  contactName?: string | null;
  cpfCnpj?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  website?: string | null;
  instagram?: string | null;
  segment?: string | null;
}

/** Pergunta (id) ← campo do Cliente, pra prefill da Identificação ao criar. */
const CLIENT_PREFILL: Record<string, keyof OnboardingClientPrefill> = {
  q1_nomeCliente: "contactName",
  q2_nomeEmpresa: "companyName",
  q3_cnpjCpf: "cpfCnpj",
  q4_whatsapp: "whatsapp",
  q5_email: "email",
  q9_segmento: "segment",
  q10_website: "website",
  q11_instagram: "instagram",
};

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

const OTHER_OPTION = "Outro";

function asString(v: AnswerValue | undefined): string {
  return typeof v === "string" ? v : "";
}

function asArray(v: AnswerValue | undefined): string[] {
  return Array.isArray(v) ? v : [];
}

/** Respostas iniciais: edição carrega o salvo; criação pré-preenche do cliente. */
function buildInitialAnswers(
  initial: OnboardingSubmissionDTO | undefined,
  client: OnboardingClientPrefill | undefined,
): Answers {
  if (initial) return { ...(initial.answers as Answers) };
  if (!client) return {};
  const answers: Answers = {};
  for (const [questionId, field] of Object.entries(CLIENT_PREFILL)) {
    const raw = client[field];
    if (!raw) continue;
    answers[questionId] =
      field === "cpfCnpj"
        ? maskCpfCnpj(raw)
        : field === "whatsapp"
          ? maskPhone(raw)
          : raw;
  }
  return answers;
}

function Field({
  question,
  value,
  onChange,
  file,
  onFile,
}: {
  question: OnboardingQuestion;
  value: AnswerValue | undefined;
  onChange: (v: AnswerValue) => void;
  file?: File;
  onFile?: (f: File | null) => void;
}) {
  const { type, label, hint, options, allowOther, mask } = question;

  if (type === "text") {
    return (
      <div>
        <label className={labelCls}>{label}</label>
        {hint && <p className="mb-1 text-[11px] text-navy-100/40">{hint}</p>}
        <input
          className={inputCls}
          value={asString(value)}
          maxLength={4000}
          placeholder={hint}
          onChange={(e) => {
            const raw = e.target.value;
            const masked =
              mask === "cpfCnpj"
                ? maskCpfCnpj(raw)
                : mask === "phone"
                  ? maskPhone(raw)
                  : raw;
            onChange(masked);
          }}
        />
      </div>
    );
  }

  if (type === "textarea") {
    return (
      <div>
        <label className={labelCls}>{label}</label>
        {hint && <p className="mb-1 text-[11px] text-navy-100/40">{hint}</p>}
        <textarea
          className={cn(inputCls, "resize-y")}
          rows={3}
          value={asString(value)}
          maxLength={4000}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    );
  }

  if (type === "file") {
    return (
      <div>
        <label className={labelCls}>{label}</label>
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-xs text-navy-100/60 transition-colors hover:border-white/30 hover:text-white">
          <Paperclip className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {file ? file.name : "Escolher arquivo…"}
          </span>
          <input
            type="file"
            className="sr-only"
            onChange={(e) => onFile?.(e.target.files?.[0] ?? null)}
          />
        </label>
        {file && (
          <button
            type="button"
            onClick={() => onFile?.(null)}
            className="mt-1 inline-flex items-center gap-1 text-[11px] text-navy-100/40 hover:text-red-300"
          >
            <X className="h-3 w-3" />
            Remover
          </button>
        )}
      </div>
    );
  }

  const opts = options ?? [];
  const hasOther = Boolean(allowOther);

  if (type === "radio") {
    const current = asString(value);
    const isOtherSelected =
      hasOther &&
      (current === OTHER_OPTION || (current !== "" && !opts.includes(current)));
    const useSelect = opts.length > 6;

    return (
      <div>
        <label className={labelCls}>{label}</label>
        {hint && <p className="mb-1 text-[11px] text-navy-100/40">{hint}</p>}
        {useSelect ? (
          <select
            className={inputCls}
            value={
              opts.includes(current)
                ? current
                : isOtherSelected
                  ? OTHER_OPTION
                  : ""
            }
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="" className="bg-navy-950">
              Selecione…
            </option>
            {opts.map((o) => (
              <option key={o} value={o} className="bg-navy-950">
                {o}
              </option>
            ))}
            {hasOther && (
              <option value={OTHER_OPTION} className="bg-navy-950">
                Outro
              </option>
            )}
          </select>
        ) : (
          <div className="flex flex-wrap gap-2">
            {opts.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => onChange(o)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                  current === o
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                    : "border-white/10 text-navy-100/60 hover:bg-white/5",
                )}
              >
                {o}
              </button>
            ))}
            {hasOther && (
              <button
                type="button"
                onClick={() => onChange(OTHER_OPTION)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                  isOtherSelected
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-200"
                    : "border-white/10 text-navy-100/60 hover:bg-white/5",
                )}
              >
                Outro
              </button>
            )}
          </div>
        )}
        {hasOther && isOtherSelected && (
          <input
            className={cn(inputCls, "mt-2")}
            placeholder="Qual?"
            autoFocus
            value={current === OTHER_OPTION ? "" : current}
            maxLength={300}
            onChange={(e) => onChange(e.target.value || OTHER_OPTION)}
          />
        )}
      </div>
    );
  }

  // checkbox (multi-select)
  const selected = asArray(value);
  const otherValue = selected.find((v) => !opts.includes(v));
  const otherChecked = hasOther && otherValue !== undefined;

  const toggle = (opt: string) => {
    const next = selected.includes(opt)
      ? selected.filter((v) => v !== opt)
      : [...selected, opt];
    onChange(next);
  };

  const toggleOther = () => {
    if (otherChecked) {
      onChange(selected.filter((v) => opts.includes(v)));
    } else {
      onChange([...selected, ""]);
    }
  };

  const setOtherText = (text: string) => {
    onChange([...selected.filter((v) => opts.includes(v)), text]);
  };

  return (
    <div>
      <label className={labelCls}>{label}</label>
      {hint && <p className="mb-1 text-[11px] text-navy-100/40">{hint}</p>}
      <div
        className={cn(
          "space-y-1.5 rounded-lg border border-white/5 bg-navy-950/30 p-2.5",
          opts.length > 10 && "max-h-52 overflow-y-auto",
        )}
      >
        {opts.map((o) => (
          <label
            key={o}
            className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-navy-100/80 hover:bg-white/5"
          >
            <input
              type="checkbox"
              checked={selected.includes(o)}
              onChange={() => toggle(o)}
              className="h-4 w-4 shrink-0 accent-orange-500"
            />
            {o}
          </label>
        ))}
        {hasOther && (
          <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-navy-100/80 hover:bg-white/5">
            <input
              type="checkbox"
              checked={otherChecked}
              onChange={toggleOther}
              className="h-4 w-4 shrink-0 accent-orange-500"
            />
            Outro
          </label>
        )}
      </div>
      {otherChecked && (
        <input
          className={cn(inputCls, "mt-2")}
          placeholder="Qual?"
          autoFocus
          value={otherValue}
          maxLength={300}
          onChange={(e) => setOtherText(e.target.value)}
        />
      )}
    </div>
  );
}

export function OnboardingForm({
  clientId,
  client,
  initial,
  onClose,
  onSuccess,
}: {
  clientId: string;
  client?: OnboardingClientPrefill;
  initial?: OnboardingSubmissionDTO;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [answers, setAnswers] = useState<Answers>(() =>
    buildInitialAnswers(initial, client),
  );
  const [files, setFiles] = useState<Files>({});
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stepBoxRef = useRef<HTMLDivElement>(null);

  const totalSteps = ONBOARDING_SECTIONS.length;
  const section = ONBOARDING_SECTIONS[step];
  const isFirstStep = step === 0;
  const isLastStep = step === totalSteps - 1;

  useEffect(() => {
    stepBoxRef.current?.scrollTo({ top: 0 });
  }, [step]);

  const setAnswer = (id: string, value: AnswerValue) =>
    setAnswers((prev) => ({ ...prev, [id]: value }));

  const setFile = (kind: "logotipo" | "materiais", file: File | null) =>
    setFiles((prev) => {
      const next = { ...prev };
      if (file) next[kind] = file;
      else delete next[kind];
      return next;
    });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await fetch(
        initial
          ? `/api/painel/onboarding/${initial.id}`
          : "/api/painel/onboarding",
        {
          method: initial ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(initial ? { answers } : { clientId, answers }),
        },
      );
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setError(j.error ?? "Não foi possível salvar.");
        return;
      }
      const j = (await r.json()) as { submission: { id: string } };

      // Upload dos anexos é melhor-esforço: o diagnóstico já foi salvo, então
      // uma falha aqui não deve travar o fluxo nem ser reportada como erro.
      const uploads = (Object.entries(files) as [string, File][]).map(
        ([kind, file]) => {
          const fd = new FormData();
          fd.append("file", file);
          fd.append("kind", kind);
          return fetch(`/api/painel/onboarding/${j.submission.id}/documentos`, {
            method: "POST",
            body: fd,
          }).catch(() => undefined);
        },
      );
      await Promise.all(uploads);

      onSuccess();
    } catch {
      setError("Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const goNext = () => {
    if (isLastStep) {
      void save();
      return;
    }
    setStep((s) => Math.min(s + 1, totalSteps - 1));
  };

  const goBack = () => setStep((s) => Math.max(s - 1, 0));

  return (
    <div>
      <p className="mb-4 text-xs leading-relaxed text-navy-100/50">
        Diagnóstico completo de negócio — fica na ficha do cliente e serve de
        base pros projetos. As respostas ficam salvas e podem ser editadas
        depois.
      </p>

      <div className="mb-4">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-navy-100/40">
          <span>
            Etapa {step + 1} de {totalSteps}
          </span>
          <span className="font-medium text-orange-300/80">
            {section.title}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400 transition-all"
            style={{ width: `${((step + 1) / totalSteps) * 100}%` }}
          />
        </div>
      </div>

      <div
        ref={stepBoxRef}
        className="max-h-[50vh] space-y-4 overflow-y-auto pr-1"
      >
        {section.questions.map((q) => (
          <Field
            key={q.id}
            question={q}
            value={answers[q.id]}
            onChange={(v) => setAnswer(q.id, v)}
            file={q.fileKind ? files[q.fileKind] : undefined}
            onFile={q.fileKind ? (f) => setFile(q.fileKind!, f) : undefined}
          />
        ))}
      </div>

      {error && <p className="mt-4 text-xs text-red-300">{error}</p>}

      <div className="mt-6 flex items-center justify-between gap-2 border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white"
        >
          Cancelar
        </button>
        <div className="flex gap-2">
          {!isFirstStep && (
            <button
              type="button"
              onClick={goBack}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" />
              Voltar
            </button>
          )}
          <button
            type="button"
            onClick={goNext}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-orange-500 to-amber-400 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50 disabled:hover:scale-100"
          >
            {isLastStep ? (
              <>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {initial ? "Salvar" : "Salvar onboarding"}
              </>
            ) : (
              <>
                Próximo
                <ChevronRight className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
