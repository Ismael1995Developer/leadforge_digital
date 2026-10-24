"use client";

import {
  AlertTriangle,
  FolderOpen,
  Layers,
  RefreshCw,
  Replace,
  X,
} from "lucide-react";
import { monthLabel } from "@backend/lib/campanhas/constants";
import type {
  PlanConflictInfo,
  PlanConflictResolution,
} from "@backend/lib/planejamento-editorial/types";
import { Modal } from "@frontend/components/panel/Modal";

interface ConflitoPlanoDialogProps {
  year: number;
  month: number;
  conflict: PlanConflictInfo;
  onResolve: (resolution: PlanConflictResolution) => void;
  onClose: () => void;
}

/**
 * Diálogo de 5 opções quando já existe um planejamento ATUAL pro
 * cliente+período. Nunca sobrescreve/exclui em silêncio — toda ação passa por
 * escolha explícita aqui.
 */
export function ConflitoPlanoDialog({
  year,
  month,
  conflict,
  onResolve,
  onClose,
}: ConflitoPlanoDialogProps) {
  return (
    <Modal title="Planejamento já existe" onClose={onClose}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 text-sm text-navy-100/70">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          Já existe um planejamento (v{conflict.existingVersion},{" "}
          {conflict.itemCount} itens) para este cliente em {monthLabel(month)}/
          {year}.
        </p>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onResolve("abrir_existente")}
            className="flex w-full items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-left transition-colors hover:bg-white/10"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-cyan-300" />
            <div>
              <p className="text-sm font-medium text-white">
                Abrir planejamento existente
              </p>
              <p className="text-xs text-navy-100/50">
                Ver e editar o que já foi gerado.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onResolve("complementar")}
            className="flex w-full items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-left transition-colors hover:bg-white/10"
          >
            <Layers className="h-4 w-4 shrink-0 text-emerald-300" />
            <div>
              <p className="text-sm font-medium text-white">
                Complementar com novos conteúdos
              </p>
              <p className="text-xs text-navy-100/50">
                Acrescenta ao planejamento atual, sem apagar nada.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onResolve("nova_versao")}
            className="flex w-full items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-left transition-colors hover:bg-white/10"
          >
            <RefreshCw className="h-4 w-4 shrink-0 text-violet-300" />
            <div>
              <p className="text-sm font-medium text-white">
                Criar nova versão
              </p>
              <p className="text-xs text-navy-100/50">
                Gera do zero como v{conflict.existingVersion + 1} — a anterior
                fica preservada no histórico.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onResolve("substituir")}
            className="flex w-full items-center gap-3 rounded-lg border border-red-400/20 bg-red-500/5 p-3 text-left transition-colors hover:bg-red-500/10"
          >
            <Replace className="h-4 w-4 shrink-0 text-red-300" />
            <div>
              <p className="text-sm font-medium text-white">
                Substituir após confirmação
              </p>
              <p className="text-xs text-navy-100/50">
                Remove os itens em Rascunho do planejamento anterior. Itens já
                Aprovados ou Publicados são preservados.
              </p>
            </div>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5 hover:text-white"
        >
          <X className="h-4 w-4" />
          Cancelar
        </button>
      </div>
    </Modal>
  );
}
