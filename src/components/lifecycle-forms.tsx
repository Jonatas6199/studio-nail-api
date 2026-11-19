"use client";
import { useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { formatDate, money, paidFor, todayISO, uid, METHODS, type Appointment, type Payment, type Store } from "@/lib/model";
import type { RefundInput } from "@/lib/deletion";
import { PaymentEditor } from "./editors";
import { Button } from "./ui";

export function CompleteAppointment({ store, appointment, onComplete, onBack }: { store: Store; appointment: Appointment; onComplete: (payment?: Payment) => Promise<boolean>; onBack: () => void }) {
  const remaining = Math.max(0, appointment.price - paidFor(store, appointment.id));
  return <div className="completion-flow"><p className="info-box">{appointment.pricePending ? "O valor deste atendimento ainda está a definir. Você pode concluir e registrar o recebimento depois de ajustar o preço." : `Saldo restante: ${money(remaining)}. Você pode registrar todo o saldo ou um pagamento parcial.`}</p>
    {!appointment.pricePending && remaining > 0 ? <PaymentEditor appointment={appointment} store={store} onSave={payment => { void onComplete(payment); }} onClose={onBack} submitLabel="Concluir e registrar pagamento" alternativeAction={{ label: "Concluir sem registrar agora", onClick: () => { void onComplete(); } }} /> : <div className="form-footer"><Button variant="secondary" onClick={onBack}>Voltar</Button><Button icon={Check} onClick={() => { void onComplete(); }}>Concluir atendimento</Button></div>}
  </div>;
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
