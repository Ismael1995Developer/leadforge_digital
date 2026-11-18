import { toast } from "sonner";

/**
 * Ação otimista do painel (Feature-045.6): a tela muda na hora e, se o
 * servidor recusar (resposta não-ok) ou a rede cair, volta ao estado de antes
 * com um aviso. Generaliza o que o quadro de tarefas (`persistMove`) e o
 * WhatsApp já faziam em casos próprios.
 *
 * `rollback` restaura um retrato tirado NO CLIQUE (o estado da renderização),
 * não um valor capturado dentro do `setState` — o React só executa o updater
 * na próxima renderização, que pode vir depois de uma resposta rápida.
 *
 * Só para ações simples e reversíveis na tela (apagar da lista, favoritar,
 * renomear). Nunca para dinheiro ou ação com efeito colateral externo.
 */
export async function optimisticAction({
  apply,
  rollback,
  request,
  errorMessage,
}: {
  apply: () => void;
  rollback: () => void;
  request: () => Promise<Response>;
  errorMessage: string;
}): Promise<boolean> {
  apply();
  try {
    const res = await request();
    if (res.ok) return true;
  } catch {
    // rede fora: cai no desfazer abaixo
  }
  rollback();
  toast.error(errorMessage);
  return false;
}
