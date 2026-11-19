import type { Payment, Store } from "./model";

// Receipts pay the base procedure first; the rest belongs to the additional service.
export function allocateAdditionalPayments(store: Store): Store {
  const running = new Map<string, number>();
  const payments: Payment[] = store.payments.map(payment => {
    const appointment = store.appointments.find(a => a.id === payment.appointmentId);
    if (!appointment || payment.deletedAppointment) return payment;
    const total = (running.get(appointment.id) ?? 0) + payment.amount;
    running.set(appointment.id, total);
    const additional = Math.min(payment.amount, appointment.additionalPrice??0, Math.max(0, total - (appointment.price - (appointment.additionalPrice ?? 0))));
    const { additionalAmount: _previous, ...rest } = payment;
    return additional ? { ...rest, additionalAmount: additional } : rest;
  });
  return { ...store, payments };
}
