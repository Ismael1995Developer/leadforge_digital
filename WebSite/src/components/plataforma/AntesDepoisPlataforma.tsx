import Image from "next/image";

/**
 * Comparativo antes/depois — arte já pronta (peça de campanha real da
 * LeadForge), usada aqui como prova visual em vez de recriar o mesmo
 * conteúdo em HTML.
 */
export function AntesDepoisPlataforma() {
  return (
    <div className="mx-auto max-w-2xl">
      <div className="relative aspect-[4/5] overflow-hidden rounded-3xl border border-gray-200 shadow-xl">
        <Image
          src="/imgs/crm-whatsapp-ia/antes-depois-plataforma.png"
          alt="Antes e depois da plataforma: o mesmo WhatsApp, outra operação de vendas — IA respondendo em segundos, CRM organizando cada lead e origem rastreada"
          fill
          sizes="(max-width: 768px) 100vw, 42rem"
          className="object-cover"
        />
      </div>
    </div>
  );
}
