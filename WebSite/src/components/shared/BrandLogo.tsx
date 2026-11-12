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
}: {
  src: string;
  nome: string;
  className?: string;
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
    <img
      src={src}
      alt={nome}
      className={className}
      onError={() => setFalhou(true)}
    />
  );
}
