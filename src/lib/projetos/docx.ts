/**
 * Gerador do documento OFICIAL preenchido (.docx) — motor genérico.
 *
 * Um "modelo" é um .docx com tags docxtemplater cuja CONVENÇÃO é:
 *   - tag = nome do campo do DocumentTemplate (ex.: {codigoUC});
 *   - para campos `select`, há uma tag por opção `{campo_valor}` que
 *     resolve para ☒ (marcado) ou ☐ (desmarcado);
 *   - para campos `checkbox`, a tag `{campo}` resolve para ☒/☐;
 *   - `date` é formatado dd/mm/aaaa.
 *
 * Assim o motor não precisa de código por concessionária: basta um .docx
 * com as tags certas (embutido no repo OU enviado por upload — DocTemplate).
 */

import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import type { DocumentTemplate, FieldDef } from "./config";

const BOX_ON = "☒";
const BOX_OFF = "☐";

function isOn(raw: unknown): boolean {
  return raw === true || raw === "true" || raw === "on" || raw === "1";
}

function formatDate(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "";
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : raw;
}

/** Valor "humano" de um campo (sem checkbox/select, que viram caixas). */
function scalarValue(field: FieldDef, raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (field.type === "date") return formatDate(raw);
  return String(raw);
}

/**
 * Constrói o objeto de tags a partir dos valores do documento
 * (Project.data[docId]). Cobre toda a convenção (escalares, select→opções,
 * checkbox). Tags ausentes resolvem para "" via nullGetter.
 */
export function buildDocxTags(
  template: DocumentTemplate,
  bag: Record<string, unknown>,
): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const field of template.fields) {
    if (field.type === "file") continue;
    const raw = bag[field.name];

    if (field.type === "checkbox") {
      tags[field.name] = isOn(raw) ? BOX_ON : BOX_OFF;
      continue;
    }

    if (field.type === "select" && field.options) {
      // Rótulo selecionado (caso o modelo use {campo} como texto).
      const selected = field.options.find((o) => o.value === raw);
      tags[field.name] = selected?.label ?? "";
      // Uma caixa por opção: {campo_valor} → ☒/☐.
      for (const opt of field.options) {
        tags[`${field.name}_${opt.value}`] =
          raw === opt.value ? BOX_ON : BOX_OFF;
      }
      continue;
    }

    tags[field.name] = scalarValue(field, raw);
  }
  return tags;
}

/** Preenche o modelo .docx com as tags e devolve os bytes do documento. */
export function renderDocxTemplate(
  templateBytes: Buffer | Uint8Array,
  tags: Record<string, string>,
): Buffer {
  const zip = new PizZip(templateBytes);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => "",
  });
  doc.render(tags);
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
}

/** Atalho: monta as tags e renderiza num passo só. */
export function generateOfficialDocx(
  template: DocumentTemplate,
  bag: Record<string, unknown>,
  templateBytes: Buffer | Uint8Array,
): Buffer {
  return renderDocxTemplate(templateBytes, buildDocxTags(template, bag));
}
