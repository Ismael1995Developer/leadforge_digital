"use client";

import { useState } from "react";

/**
 * Logo de produto servida de `Front_End/public/brand/<produto>/` (o Astro usa
 * essa pasta como `publicDir`). Enquanto o arquivo não existir, mostra o nome
 * em texto: a página nunca fica com imagem quebrada.
 */
export function BrandLogo({
  src,
  nome,
  className = "h-10 w-auto",
  tamanho,
}: {
  src: string;
  nome: string;
  className?: string;
  /** Lado em px de uma logo quadrada (width/height evitam salto de layout). */
  tamanho?: number;
}) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) {
    return (
      <span className="text-xl font-extrabold tracking-tight text-white">
        {nome}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- site portável (Astro): sem next/image
    <img
      src={src}
      alt={nome}
      width={tamanho}
      height={tamanho}
      className={className}
      onError={() => setFalhou(true)}
    />
  );
}
