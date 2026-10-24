"use client";

/**
 * Exportação do Cofre — confirmação e entrega.
 *
 * Dois momentos separados de propósito:
 *
 * 1. **Escolher e confirmar.** Incluir senhas exige um segundo consentimento,
 *    porque é o que transforma uma planilha administrativa num arquivo de
 *    credenciais.
 * 2. **Receber.** A senha do arquivo aparece UMA vez, nesta tela. Ela não é
 *    gravada em lugar nenhum — nem no banco, nem em log, nem no e-mail. Quem
 *    exportou copia e manda por outro canal.
 *
 * O download é montado do base64 da resposta: a senha nunca viaja em URL nem
 * em cabeçalho, que são justamente os lugares que proxy e histórico guardam.
 */

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@frontend/components/panel/Modal";
import { SPACE_OPTIONS } from "@backend/lib/spaces/config";

interface Resultado {
  fileName: string;
  fileBase64: string;
  filePassword: string;
  count: number;
  includeSecrets: boolean;
}

export function ExportarCofreModal({
  spaceAtual,
  onClose,
}: {
  spaceAtual: string;
  onClose: () => void;
}) {
  const [escopo, setEscopo] = useState(spaceAtual);
  const [somenteAtivos, setSomenteAtivos] = useState(false);
  const [comSenhas, setComSenhas] = useState(false);
  const [confirmou, setConfirmou] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [copiou, setCopiou] = useState(false);

  async function exportar() {
    setGerando(true);
    setErro(null);
    try {
      const res = await fetch("/api/painel/acessos/exportar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(escopo === "todos" ? {} : { space: escopo }),
          onlyActive: somenteAtivos,
          includeSecrets: comSenhas,
          confirmSecrets: comSenhas ? confirmou : false,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error ?? "Não foi possível exportar.");
      setResultado(json as Resultado);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setGerando(false);
    }
  }

  function baixar() {
    if (!resultado) return;
    // Reconstrói o binário no navegador — o arquivo nunca existiu em disco no
    // servidor, então não há temporário com segredo para limpar.
    const bytes = Uint8Array.from(atob(resultado.fileBase64), (c) =>
      c.charCodeAt(0),
    );
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/zip" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = resultado.fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copiarSenha() {
    if (!resultado) return;
    await navigator.clipboard.writeText(resultado.filePassword);
    setCopiou(true);
    toast.success("Senha copiada. Envie por um canal separado do arquivo.");
    setTimeout(() => setCopiou(false), 2500);
  }

  const podeExportar = !gerando && (!comSenhas || confirmou);

  return (
    <Modal
      title={resultado ? "Exportação pronta" : "Exportar cofre"}
      onClose={onClose}
      footer={
        resultado ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={baixar}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              <Download className="h-4 w-4" aria-hidden />
              Baixar arquivo
            </button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 px-4 py-2 text-sm text-navy-100/70 hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={exportar}
              disabled={!podeExportar}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {gerando && <Loader2 className="h-4 w-4 animate-spin" />}
              Gerar exportação
            </button>
          </div>
        )
      }
    >
      {resultado ? (
        <div className="space-y-4">
          <p className="text-sm text-navy-100/70">
            {resultado.count} registro(s){" "}
            {resultado.includeSecrets ? "com senhas" : "sem senhas"}.
          </p>

          {resultado.includeSecrets && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                <ShieldAlert className="h-4 w-4" aria-hidden />
                Guarde a senha do arquivo agora
              </p>
              <p className="mt-1 text-xs text-amber-100/80">
                Ela aparece uma única vez e não fica salva em lugar nenhum. Se
                perder, basta exportar de novo. Envie o arquivo e a senha por
                canais diferentes.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code className="flex-1 select-all rounded-lg bg-navy-950/60 px-3 py-2 font-mono text-sm tracking-wider text-white">
                  {resultado.filePassword}
                </code>
                <button
                  type="button"
                  onClick={copiarSenha}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs text-navy-100/80 hover:bg-white/5"
                >
                  {copiou ? (
                    <Check className="h-4 w-4 text-emerald-300" aria-hidden />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden />
                  )}
                  {copiou ? "Copiado" : "Copiar"}
                </button>
              </div>
            </div>
          )}

          <p className="text-[11px] text-navy-100/40">
            O arquivo é um ZIP com criptografia AES-256. Abra com 7-Zip, WinRAR
            ou pelo próprio Windows/macOS, informando a senha.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label
              htmlFor="export-escopo"
              className="mb-1 block text-xs font-medium text-navy-100/60"
            >
              Espaço
            </label>
            <select
              id="export-escopo"
              value={escopo}
              onChange={(e) => setEscopo(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            >
              <option value="todos">Todos os espaços autorizados</option>
              {SPACE_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-sm text-navy-100/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-emerald-500"
              checked={somenteAtivos}
              onChange={(e) => setSomenteAtivos(e.target.checked)}
            />
            Somente acessos ativos
          </label>

          <div className="rounded-xl border border-white/10 bg-white/5 p-3">
            <label className="flex items-center gap-2 text-sm text-white">
              <input
                type="checkbox"
                className="h-4 w-4 accent-amber-500"
                checked={comSenhas}
                onChange={(e) => {
                  setComSenhas(e.target.checked);
                  if (!e.target.checked) setConfirmou(false);
                }}
              />
              Incluir as senhas
            </label>

            {comSenhas && (
              <div className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/10 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                  Isto gera um arquivo de credenciais
                </p>
                <p className="mt-1 text-[11px] text-amber-100/80">
                  O arquivo sai cifrado e a senha dele aparece só uma vez. A
                  exportação fica registrada com seu nome.
                </p>
                <label className="mt-2 flex items-center gap-2 text-xs text-amber-100">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-amber-500"
                    checked={confirmou}
                    onChange={(e) => setConfirmou(e.target.checked)}
                  />
                  Entendo e confirmo a exportação com senhas
                </label>
              </div>
            )}
          </div>

          {erro && (
            <p role="alert" className="text-sm text-red-300">
              {erro}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
