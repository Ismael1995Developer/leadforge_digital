"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, Trash2 } from "lucide-react";

type Status = "idle" | "recording" | "sending";

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) {
    return undefined;
  }
  return MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c));
}

function fmtTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Botão de microfone que grava uma nota de voz (MediaRecorder) e a envia como
 * blob para `onSend`. Enquanto grava, ocupa a linha inteira do compositor
 * (cancelar/enviar) — fica sempre montado durante a gravação para não perder
 * o estado interno ao alternar com o resto do compositor.
 */
export function VoiceRecorder({
  onSend,
  onRecordingChange,
}: {
  onSend: (blob: Blob) => Promise<void>;
  onRecordingChange?: (recording: boolean) => void;
}) {
  const [status, setStatus] = useState<Status>("idle");
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const supported =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  useEffect(() => {
    onRecordingChange?.(status === "recording");
  }, [status, onRecordingChange]);

  const cleanup = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
  };

  useEffect(() => cleanup, []);

  const start = async () => {
    if (!supported || status !== "idle") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined,
      );
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorderRef.current = recorder;
      recorder.start();
      setSeconds(0);
      setStatus("recording");
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      cleanup();
      setStatus("idle");
    }
  };

  const cancel = () => {
    try {
      recorderRef.current?.stop();
    } catch {
      /* já parado */
    }
    cleanup();
    setStatus("idle");
  };

  const finish = () => {
    const recorder = recorderRef.current;
    if (!recorder || status !== "recording") return;
    const mimeType = recorder.mimeType || "audio/webm";
    if (timerRef.current) clearInterval(timerRef.current);
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mimeType });
      cleanup();
      setStatus("sending");
      onSend(blob)
        .catch(() => undefined)
        .finally(() => setStatus("idle"));
    };
    recorder.stop();
  };

  if (status === "recording") {
    return (
      <div className="flex flex-1 items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2">
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400/70" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
        </span>
        <span className="font-mono text-sm tabular-nums text-red-200">
          {fmtTime(seconds)}
        </span>
        <span className="flex-1 text-xs text-red-200/50">Gravando áudio…</span>
        <button
          type="button"
          onClick={cancel}
          aria-label="Cancelar gravação"
          className="shrink-0 rounded-lg p-1.5 text-red-200/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Trash2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={finish}
          aria-label="Enviar áudio"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white transition-colors hover:bg-emerald-500"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void start()}
      disabled={!supported || status === "sending"}
      title={
        supported
          ? "Gravar áudio"
          : "Gravação de voz não suportada neste navegador"
      }
      aria-label="Gravar áudio"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-navy-100/50 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-40"
    >
      {status === "sending" ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : (
        <Mic className="h-5 w-5" />
      )}
    </button>
  );
}
