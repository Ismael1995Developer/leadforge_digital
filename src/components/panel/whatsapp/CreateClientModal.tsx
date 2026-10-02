"use client";

import { getSpace, type SpaceId } from "@/lib/spaces/config";
import { maskPhone } from "@/utils/masks";
import { isLidJid, jidToNumber } from "@/lib/whatsapp/ui";
import type { WaChat } from "@/lib/whatsapp/types";
import { Modal } from "@/components/panel/Modal";
import { ClienteForm } from "@/components/panel/clientes/ClienteForm";

/** Dígitos locais (sem +55) para o campo whatsapp do CRM — mesma convenção do form de clientes. */
function localDigits(jid: string): string {
  // `@lid` não é telefone: melhor o campo vazio que um WhatsApp errado no CRM.
  if (isLidJid(jid)) return "";
  const digits = jidToNumber(jid).replace(/\D/g, "");
  return digits.length >= 12 && digits.startsWith("55")
    ? digits.slice(2)
    : digits;
}

/** Cria um cliente/lead no CRM a partir de uma conversa do WhatsApp. */
export function CreateClientModal({
  account,
  chat,
  onClose,
}: {
  account: SpaceId;
  chat: WaChat;
  onClose: () => void;
}) {
  const space = getSpace(account);
  const name = chat.customName || chat.name || jidToNumber(chat.id);

  return (
    <Modal title="Criar cliente no CRM" onClose={onClose}>
      <ClienteForm
        segments={space.segments}
        prefill={{
          companyName: name,
          contactName: name,
          whatsapp: maskPhone(localDigits(chat.id)),
        }}
        onCancel={onClose}
        onSuccess={onClose}
      />
    </Modal>
  );
}
