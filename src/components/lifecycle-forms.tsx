"use client";
import { defaultReceiptDate } from "@/lib/receipt-date";
import { useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { formatDate, money, paidFor, todayISO, uid, METHODS, type Appointment, type Payment, type Store } from "@/lib/model";
import type { RefundInput } from "@/lib/deletion";
import { Button } from "./ui";

export function CompleteAppointment({ store, appointment, onComplete, onBack }: { store: Store; appointment: Appointment; onComplete: (payment?: Payment, additional?: {amount:number;description:string}) => Promise<boolean>; onBack: () => void }) {
  const [hasAdditional,setHasAdditional]=useState(!!appointment.additionalPrice), [additionalValue,setAdditionalValue]=useState(String((appointment.additionalPrice??0)/100)), [description,setDescription]=useState(appointment.additionalDescription??"");
  const [received,setReceived]=useState<string|null>(null), [dateOverride,setDate]=useState<string|null>(null), [method,setMethod]=useState("Pix"), [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [paymentId]=useState(uid), base=appointment.price-(appointment.additionalPrice??0), extra=hasAdditional?Math.round(Number(additionalValue)*100):0;
  const total=base+extra, paid=paidFor(store,appointment.id), remaining=Math.max(0,total-paid);
  const receiptKind=paid===0&&Math.round(Number(received??remaining/100)*100)<total?"deposit":"balance",date=dateOverride??defaultReceiptDate(receiptKind,appointment.date);
  async function finish(record:boolean) {
    if(busy)return;
    if(!appointment.pricePending&&(!Number.isSafeInteger(extra)||extra<0||hasAdditional&&extra===0||total>100000000||total<paid)){setError("Confira o adicional. O total precisa cobrir os valores já recebidos.");return;}
    const value=record&&!appointment.pricePending?Math.round(Number(received??remaining/100)*100):0;
    if(!Number.isSafeInteger(value)||value<0||value>remaining||record&&remaining>0&&value===0){setError("Informe um recebimento maior que zero e até o saldo restante.");return;}
    setBusy(true);setError("");
    try {if(!await onComplete(value?{id:paymentId,appointmentId:appointment.id,amount:value,date,method,kind:paid===0&&value<total?"deposit":"balance"}:undefined,appointment.pricePending?undefined:{amount:extra,description:hasAdditional?description.trim():""}))setError("Não foi possível concluir. Confira a mensagem do sistema.");}finally{setBusy(false);}
  }
  return <form className="completion-flow editor-form" onSubmit={e=>{e.preventDefault();void finish(true);}}>
    {appointment.pricePending?<p className="info-box">O valor está a definir. Você pode concluir agora e ajustar o preço e o pagamento depois.</p>:<>
      <label className="checkbox-label"><input type="checkbox" checked={hasAdditional} onChange={e=>{setHasAdditional(e.target.checked);setReceived(null);setError("");}}/>Incluir adicional no atendimento</label>
      {hasAdditional&&<div className="additional-fields"><label>Valor do adicional (R$)<input type="number" min="0.01" max="1000000" step="0.01" required value={additionalValue} onChange={e=>{setAdditionalValue(e.target.value);setReceived(null);}}/></label><label>Descrição do adicional (opcional)<input maxLength={200} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Decoração, esmalte magnético, reconstrução…"/></label></div>}
      <div className="payment-totals"><div><span>Procedimento</span><strong>{money(base)}</strong></div><div><span>Adicional</span><strong>{money(Number.isFinite(extra)?extra:0)}</strong></div><div><span>Total do atendimento</span><strong>{money(Number.isFinite(total)?total:base)}</strong></div><div><span>Já recebido</span><strong>{money(paid)}</strong></div><div><span>Saldo restante</span><strong>{money(Number.isFinite(remaining)?remaining:0)}</strong></div></div>
      {remaining>0&&<><div className="form-grid"><label>Valor recebido agora (R$)<input type="number" min="0.01" max={remaining/100} step="0.01" required value={received??String(remaining/100)} onChange={e=>setReceived(e.target.value)}/></label><label>Data do recebimento<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label></div><label>Forma de pagamento<select value={method} onChange={e=>setMethod(e.target.value)}>{METHODS.map(m=><option key={m}>{m}</option>)}</select></label></>}
    </>}
    <p className="form-hint">O adicional faz parte do atendimento. O registro de pagamento é manual. Depois da conclusão, você poderá revisar a mensagem de cuidados.</p>
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="form-footer"><Button variant="secondary" disabled={busy} onClick={onBack}>Voltar</Button>{!appointment.pricePending&&remaining>0&&<Button variant="secondary" disabled={busy} onClick={()=>void finish(false)}>Concluir sem registrar agora</Button>}<Button type="submit" icon={Check} disabled={busy}>{remaining>0&&!appointment.pricePending?"Concluir e registrar pagamento":"Concluir atendimento"}</Button></div>
  </form>;
}

export function DeleteRecords({ store, appointments, clientName, deletingClient = false, onDelete, onBack }: { store: Store; appointments: Appointment[]; clientName: string; deletingClient?: boolean; onDelete: (refunds: RefundInput[]) => Promise<boolean>; onBack: () => void }) {
  const today = todayISO(), paidAppointments = appointments.filter(a => paidFor(store, a.id) > 0);
  const [inputs, setInputs] = useState<RefundInput[]>(() => paidAppointments.map(a => ({ id: uid(), appointmentId: a.id, date: today, method: "" })));
  const [confirmed, setConfirmed] = useState(false), [refunded, setRefunded] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const total = paidAppointments.reduce((sum, a) => sum + paidFor(store, a.id), 0);
  function change(id: string, key: "date" | "method", value: string) { setInputs(rows => rows.map(row => row.appointmentId === id ? { ...row, [key]: value } : row)); }
  return <form className="editor-form delete-records" onSubmit={async e => {
    e.preventDefault(); if (busy || !confirmed || total > 0 && !refunded) return;
    setBusy(true); setError(""); try { if (!await onDelete(inputs)) setError("Não foi possível concluir a exclusão. Confira a mensagem do sistema antes de tentar novamente."); } finally { setBusy(false); }
  }}>
    <p><strong>{clientName}</strong></p>
    {deletingClient ? <p>{appointments.length ? `Esta cliente tem ${appointments.length} agendamento(s) futuro(s). Eles também serão excluídos.` : "O cadastro será ocultado. Esta cliente não tem agendamentos futuros para excluir."} Os atendimentos passados e os movimentos financeiros serão preservados.</p> : <p>O agendamento será retirado da agenda e da ficha da cliente. O registro será preservado no banco e os lembretes serão interrompidos.</p>}
    {appointments.length > 0 && <div className="delete-appointment-list">{appointments.map(a => <div key={a.id}><strong>{formatDate(a.date, { day: "2-digit", month: "2-digit", year: "numeric" })} · {a.timeUnknown ? "Sem horário" : a.time}</strong><small>{a.procedures.map(p => p.name).join(" + ")}</small><small>Recebido: {money(paidFor(store, a.id))}</small></div>)}</div>}
    {total > 0 && <><p className="warning-box">Total a devolver: <strong>{money(total)}</strong>. Faça a devolução pelo meio combinado com a cliente e informe os dados abaixo. O sistema registra a devolução e não transfere dinheiro.</p>
      {paidAppointments.map(a => { const input = inputs.find(row => row.appointmentId === a.id)!; const minDate = store.payments.filter(p => p.appointmentId === a.id && p.amount > 0).map(p => p.date).sort().at(-1); return <fieldset className="refund-fields" key={a.id}><legend>Devolução de {money(paidFor(store, a.id))} · atendimento de {formatDate(a.date)}</legend><div className="form-grid"><label>Data da devolução<input type="date" required min={minDate} max={today} value={input.date} onChange={e => change(a.id, "date", e.target.value)} /></label><label>Forma da devolução<select required value={input.method} onChange={e => change(a.id, "method", e.target.value)}><option value="">Selecione</option>{METHODS.map(method => <option key={method}>{method}</option>)}</select></label></div></fieldset>; })}
      <label className="checkbox-label"><input type="checkbox" checked={refunded} onChange={e => setRefunded(e.target.checked)} />Confirmo que já devolvi manualmente os {money(total)}.</label></>}
    <label className="checkbox-label"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{deletingClient ? "Confirmo a exclusão da cliente e dos agendamentos futuros listados." : "Confirmo a exclusão deste agendamento."}</label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-footer"><Button variant="secondary" onClick={onBack} disabled={busy}>Voltar</Button><Button type="submit" icon={Trash2} variant="danger" disabled={busy || !confirmed || total > 0 && !refunded}>{deletingClient ? "Excluir cliente e confirmar" : "Excluir agendamento"}</Button></div>
  </form>;
}
