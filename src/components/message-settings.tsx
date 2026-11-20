"use client";
import { useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { DEFAULT_TEMPLATES, TEMPLATE_FIELDS, RETURN_FIELDS, INTERVAL_FIELDS, renderMessage, renderReturnMessage, renderIntervalMessage, validTemplate, type MessageTemplates, type TemplateKind } from "@/lib/message-templates";
import type { Store } from "@/lib/model";
import { Button, SectionTitle } from "./ui";

export function MessageSettings({ store, onSave }: { store: Store; onSave: (templates: MessageTemplates) => Promise<boolean> }) {
  const [templates, setTemplates] = useState<MessageTemplates>({ ...DEFAULT_TEMPLATES, ...store.messageTemplates });
  const [kind, setKind] = useState<TemplateKind>("confirmation");
  const [error, setError] = useState(""); const [saving, setSaving] = useState(false); const ref = useRef<HTMLTextAreaElement>(null);
  const fields = kind === "return" ? RETURN_FIELDS : kind === "longInterval" ? INTERVAL_FIELDS : TEMPLATE_FIELDS;
  const preview = kind === "return"
    ? renderReturnMessage({ client: "Cliente de exemplo", phone: "", date: "2026-10-15", procedures: ["Alinhamento de lâmina"], business: store.business.name }, 35, templates.return)
    : kind === "longInterval" ? renderIntervalMessage({client:"Cliente de exemplo",phone:"",date:"2026-11-01",procedures:["Alinhamento de lâmina"],business:store.business.name,lastAppointmentId:"exemplo",nextDate:"2026-12-01",nextTime:"14:00",nextTimeUnknown:false,nextProcedures:["Alinhamento de lâmina"],intervalDays:30},18,templates.longInterval)
    : renderMessage({ client: "Cliente de exemplo", phone: "", date: "2026-12-10", time: "14:00", procedures: ["Alinhamento de lâmina"], price: 14000, paid: 7000, deposit: 7000, address: store.business.address || "Rua das Flores, 10", business: store.business.name }, templates[kind]);
  function insert(field: string) {
    const input = ref.current, start = input?.selectionStart ?? templates[kind].length, end = input?.selectionEnd ?? start, token = `{${field}}`;
    setTemplates({ ...templates, [kind]: templates[kind].slice(0, start) + token + templates[kind].slice(end) });
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + token.length, start + token.length); });
  }
  return <><SectionTitle eyebrow="DO SEU JEITO" title="Suas mensagens" description="Personalize as confirmações, os lembretes, os cuidados após o atendimento, os cancelamentos e os convites de retorno." />
    <div className="template-layout"><form className="panel template-editor editor-form" onSubmit={async e => {
      e.preventDefault();
      if (!Object.entries(templates).every(([key, value]) => validTemplate(value, key === "return" ? RETURN_FIELDS : key === "longInterval" ? INTERVAL_FIELDS : TEMPLATE_FIELDS))) { setError("Preencha os seis modelos e use somente os campos de cada modelo."); return; }
      setSaving(true); setError(""); try { await onSave(templates); } finally { setSaving(false); }
    }}>
      <div className="segmented template-tabs" aria-label="Modelo de mensagem">{([['confirmation', 'Confirmação'], ['reminder', 'Lembrete'], ['aftercare', 'Pós-atendimento'], ['cancellation', 'Cancelamento'], ['return', 'Sem retorno marcado'], ['longInterval', 'Intervalo longo']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={kind === key} className={kind === key ? "active" : ""} onClick={() => setKind(key)}>{label}</button>)}</div>
      <label htmlFor="message-template">Texto padrão</label><textarea id="message-template" ref={ref} value={templates[kind].replaceAll("{atelie}","{studio}")} maxLength={2000} rows={12} onChange={e => setTemplates({ ...templates, [kind]: e.target.value.replaceAll("{studio}","{atelie}") })} />
      <div><p className="form-hint">Toque em um campo para inserir os dados:</p><div className="template-fields">{fields.map(field => <button key={field} type="button" onClick={() => insert(field)}>{`{${field==="atelie"?"studio":field}}`}</button>)}</div></div>
      <p className="form-hint">{kind === "return" ? "Para clientes sem próximo horário: usa o último atendimento concluído e os dias desde aquela data." : kind === "longInterval" ? "Para clientes que já têm um próximo horário: usa as duas datas e o intervalo entre elas. A mensagem não altera o agendamento." : 'O campo {pagamento} informa sinal, saldo ou quitação conforme os registros.'} A prévia usa dados de exemplo. Você ainda pode editar cada mensagem antes de enviar.</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="form-footer"><Button variant="ghost" icon={RotateCcw} onClick={() => setTemplates({ ...templates, [kind]: DEFAULT_TEMPLATES[kind] })}>Restaurar este modelo</Button><Button type="submit" icon={Check} disabled={saving}>Salvar modelos</Button></div>
    </form><section className="panel template-preview"><p className="eyebrow">PRÉVIA COM DADOS DE EXEMPLO</p><h2>Como a cliente vai ler</h2><div className="message-bubble">{preview}</div><p className="form-hint">Nenhuma mensagem é enviada ao salvar os modelos.</p></section></div>
  </>;
}
