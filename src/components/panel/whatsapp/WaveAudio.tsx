"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, VolumeX } from "lucide-react";

export function WaveAudio({ src, fromMe }: { src: string; fromMe: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<import("wavesurfer.js").default | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setErrored(false);

    void import("wavesurfer.js").then(({ default: WaveSurfer }) => {
      if (cancelled || !containerRef.current) return;
      const wave = WaveSurfer.create({
        container: containerRef.current,
        url: src,
        height: 36,
        barWidth: 2,
        barGap: 2,
        barRadius: 2,
        waveColor: fromMe ? "rgba(255,255,255,0.45)" : "rgba(209,233,255,0.4)",
        progressColor: fromMe ? "#ffffff" : "#53bdeb",
        cursorWidth: 0,
        normalize: true,
      });
      waveRef.current = wave;
      wave.on("ready", () => setDuration(wave.getDuration()));
      wave.on("timeupdate", setCurrentTime);
      wave.on("play", () => setPlaying(true));
      wave.on("pause", () => setPlaying(false));
      wave.on("finish", () => setPlaying(false));
      // O áudio pode ter sido evictado do cache do gateway (ou o gateway ter
      // reiniciado) — sem isto, o player ficava com a onda em branco e o
      // botão de play sem nenhum feedback do porquê não tocava.
      wave.on("error", () => {
        if (!cancelled) setErrored(true);
      });
    });

    return () => {
      cancelled = true;
      waveRef.current?.destroy();
      waveRef.current = null;
    };
  }, [fromMe, src]);

  if (errored) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-black/15 px-2.5 py-2 text-navy-100/70">
        <VolumeX className="h-4 w-4 shrink-0" />
        <span className="text-xs italic">Áudio indisponível</span>
      </div>
    );
  }

  return (
    <div className="flex w-64 max-w-full items-center gap-2 py-1">
      <button
        type="button"
        onClick={() => waveRef.current?.playPause()}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/15 transition-colors hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        aria-label={playing ? "Pausar áudio" : "Reproduzir áudio"}
      >
        {playing ? (
          <Pause className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Play className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div ref={containerRef} aria-hidden="true" />
        <p className="text-right text-[10px] opacity-60">
          {formatDuration(currentTime)} / {formatDuration(duration)}
        </p>
      </div>
    </div>
  );
}

function formatDuration(value: number) {
  if (!Number.isFinite(value)) return "0:00";
  const seconds = Math.max(0, Math.floor(value));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
