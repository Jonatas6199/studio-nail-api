import { paidFor, type Appointment, type Refund, type Store } from "./model";
export type RefundInput = { id: string; appointmentId: string; date: string; method: string };

// Used only by the local demonstration; production computes refunds in one SQL transaction.
export function deleteLocally(store: Store, appointments: Appointment[], inputs: RefundInput[], clientId?: string): Store {
  const ids = new Set(appointments.map(a => a.id));
  const refunds: Refund[] = inputs.map(input => {
    const appointment = appointments.find(a => a.id === input.appointmentId)!;
    return { ...input, amount: paidFor(store, appointment.id), clientName: store.clients.find(c => c.id === appointment.clientId)?.name ?? "Cliente" };
  });
  return {
    ...store, appointments: store.appointments.filter(a => !ids.has(a.id)), refunds: [...(store.refunds ?? []), ...refunds],
    clients: clientId ? store.clients.map(c => c.id === clientId ? { ...c, deletedAt: new Date().toISOString() } : c) : store.clients,
    payments: store.payments.map(p => { const a = appointments.find(a => a.id === p.appointmentId); return a ? { ...p, deletedAppointment: true, clientName: store.clients.find(c => c.id === a.clientId)?.name, appointmentDate: a.date } : p; }),
    messages: store.messages?.filter(m => !ids.has(m.appointmentId)), returnMessages: store.returnMessages?.filter(m => !ids.has(m.appointmentId) && m.clientId !== clientId),
    intervalMessages: store.intervalMessages?.filter(m => !ids.has(m.appointmentId) && !ids.has(m.context.lastAppointmentId) && m.clientId !== clientId),
  };
}
