"use client";

/**
 * Confirmações de avanço e retorno de etapa (C2.2), usadas pelo detalhe do
 * projeto e pelo Kanban. Nada muda na tela antes de o servidor aceitar: se o
 * gate recusar, o diálogo lista as tarefas obrigatórias que faltam.
 */

import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Modal } from "@frontend/components/panel/Modal";
import {
  stageGateBreakdownLines,
  type RemainingRequiredTasks,
} from "@backend/lib/planejamentos/stage-flow";
import type { StageActionResult } from "./stage-actions";

function GateBlocked({
  error,
  remaining,
}: {
  error: string;
  remaining?: RemainingRequiredTasks;
}) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200"
    >
      <p>{error}</p>
      {remaining && stageGateBreakdownLines(remaining).length > 0 && (
        <p className="mt-1 text-xs text-red-200/80">
          {stageGateBreakdownLines(remaining).join(" · ")}
        </p>
      )}
      {remaining && remaining.titles.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5">
          {remaining.titles.map((t, i) => (
            <li key={`${t}-${i}`}>{t}</li>
          ))}
          {remaining.count > remaining.titles.length && (
            <li className="list-none text-red-200/70">
              e mais {remaining.count - remaining.titles.length}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export function StageAdvanceDialog({
  fromLabel,
  toLabel,
  isBeta,
  onCancel,
  onConfirm,
  onDone,
}: {
  fromLabel: string;
  /** `null` = a etapa concluída é a última (o projeto termina). */
  toLabel: string | null;
  isBeta: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<StageActionResult>;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Extract<
    StageActionResult,
    { ok: false }
  > | null>(null);

  async function confirm() {
    setSaving(true);
    setFailure(null);
    const result = await onConfirm();
    setSaving(false);
    if (result.ok) onDone();
    else setFailure(result);
  }

  return (
    <Modal
      title="Avançar etapa"
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Avançar
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-navy-100/80">
          Concluir <strong className="text-white">{fromLabel}</strong>
          {toLabel ? (
            <>
              {" "}
              e iniciar <strong className="text-white">{toLabel}</strong>?
            </>
          ) : (
            " e encerrar o projeto?"
          )}
        </p>
        {isBeta && (
          <p className="text-xs text-amber-200">
            Concluir o Beta inicia a garantia do projeto.
          </p>
        )}
        {failure && (
          <GateBlocked error={failure.error} remaining={failure.remaining} />
        )}
      </div>
    </Modal>
  );
}

export function StageRevertDialog({
  fromLabel,
  toLabel,
  warrantyWarning,
  onCancel,
  onConfirm,
  onDone,
}: {
  /** `null` = o projeto estava concluído. */
  fromLabel: string | null;
  toLabel: string;
  warrantyWarning: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<StageActionResult>;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();

  async function confirm() {
    if (trimmed.length < 3) {
      setError("Informe a justificativa para voltar a etapa.");
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onConfirm(trimmed);
    setSaving(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <Modal
      title="Voltar etapa"
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving || trimmed.length < 3}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Voltar etapa
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-navy-100/80">
          {fromLabel ? (
            <>
              Voltar de <strong className="text-white">{fromLabel}</strong> para{" "}
              <strong className="text-white">{toLabel}</strong>?
            </>
          ) : (
            <>
              Reabrir <strong className="text-white">{toLabel}</strong> de um
              projeto concluído?
            </>
          )}
        </p>
        {warrantyWarning && (
          <p className="text-xs text-amber-200">
            Voltar para o Beta encerra a janela de garantia até o Beta ser
            concluído de novo.
          </p>
        )}
        <div>
          <label
            htmlFor="stage-revert-reason"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            Justificativa *
          </label>
          <textarea
            id="stage-revert-reason"
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-[90px] w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-amber-400/60 focus:outline-none"
            placeholder="Ex.: revisão do escopo com o cliente"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function StageInitializeDialog({
  onCancel,
  onConfirm,
  onDone,
}: {
  onCancel: () => void;
  onConfirm: () => Promise<StageActionResult>;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setSaving(true);
    setError(null);
    const result = await onConfirm();
    setSaving(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <Modal
      title="Inicializar etapas padrão"
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Inicializar
          </button>
        </div>
      }
    >
      <div className="space-y-2 text-sm text-navy-100/80">
        <p>
          Cria as 7 etapas padrão, todas pendentes, começando no Backlog. A
          partir daí, cada avanço fica registrado no histórico.
        </p>
        <p className="text-xs text-navy-100/50">
          As tarefas já existentes continuam em “Sem etapa” até você
          classificá-las na aba Tarefas — nenhuma etapa é deduzida pelo título.
        </p>
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Cancelar o projeto: motivo obrigatório. "Voltar" fecha sem cancelar. */
export function ProjectCancelDialog({
  projectName,
  onCancel,
  onConfirm,
  onDone,
}: {
  projectName: string;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<StageActionResult>;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();

  async function confirm() {
    if (trimmed.length < 3) {
      setError("Informe o motivo do cancelamento.");
      return;
    }
    setSaving(true);
    setError(null);
    const result = await onConfirm(trimmed);
    setSaving(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <Modal
      title="Cancelar projeto"
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving || trimmed.length < 3}
            className="inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Cancelar projeto
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-navy-100/80">
          Cancelar <strong className="text-white">{projectName}</strong>?
        </p>
        <ul className="list-disc space-y-1 pl-5 text-xs text-navy-100/60">
          <li>As tarefas abertas do projeto são canceladas junto.</li>
          <li>
            O projeto para na etapa atual e sai das listas e do portal de
            chamados.
          </li>
          <li>Dá para reativar depois; o cliente não é avisado.</li>
        </ul>
        <div>
          <label
            htmlFor="project-cancel-reason"
            className="mb-1 block text-xs font-medium text-navy-100/60"
          >
            Motivo *
          </label>
          <textarea
            id="project-cancel-reason"
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-[90px] w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-red-400/60 focus:outline-none"
            placeholder="Ex.: cliente desistiu do projeto"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Confirmação simples (reativar ou excluir um projeto cancelado). */
export function ProjectConfirmDialog({
  title,
  confirmLabel,
  tone,
  children,
  onCancel,
  onConfirm,
  onDone,
}: {
  title: string;
  confirmLabel: string;
  tone: "danger" | "positive";
  children: ReactNode;
  onCancel: () => void;
  onConfirm: () => Promise<StageActionResult>;
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setSaving(true);
    setError(null);
    const result = await onConfirm();
    setSaving(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={saving}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              tone === "danger"
                ? "bg-red-500/90 hover:bg-red-500"
                : "bg-emerald-500/90 hover:bg-emerald-500"
            }`}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      }
    >
      <div className="space-y-2 text-sm text-navy-100/80">
        {children}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
