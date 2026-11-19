import { DEFAULT_TEMPLATES, renderMessage, type MessageTemplates } from "./message-templates";
import { addDays, paidFor, type Appointment, type MessageContext, type MessageKind, type Store } from "./model";

export function whatsappNumber(raw: string): string | null {
  const input = raw.trim();
  if (!input || /[^\d\s()+.\-]/.test(input)) return null;
  let digits = input.replace(/\D/g, "");
  const explicit = input.startsWith("+") || digits.startsWith("00");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!explicit && [10, 11].includes(digits.length)) digits = `55${digits}`;
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  if (digits.startsWith("55") && !/^55[1-9]\d[2-9]\d{7,8}$/.test(digits)) return null;
  if (!explicit && !digits.startsWith("55")) return null;
  return digits;
}

export function messageContext(store: Store, appointment: Appointment): MessageContext {
  const client = store.clients.find(c => c.id === appointment.clientId);
  return { client: client?.name ?? "Cliente", phone: client?.phone ?? "", date: appointment.date, time: appointment.time,
    procedures: appointment.procedures.map(p => p.name), price: appointment.price, paid: paidFor(store, appointment.id),
    deposit: store.payments.filter(p => p.appointmentId === appointment.id && p.kind === "deposit").reduce((sum, p) => sum + p.amount, 0),
    address: store.business.address ?? "", business: store.business.name, ...(appointment.additionalPrice ? {additionalPrice:appointment.additionalPrice} : {}), ...(appointment.pricePending ? { pricePending: true } : {}), ...(appointment.timeUnknown ? { timeUnknown: true } : {}) };
}
export function contextKey(c: MessageContext): string {
  return JSON.stringify([c.client, c.phone, c.date, c.time, c.procedures, c.price, c.paid, c.deposit, c.address, c.business, c.pricePending ?? false, c.timeUnknown ?? false,c.additionalPrice??0]);
}
export function messageReceipt(store: Store, a: Appointment, kind: MessageKind) {
  const context = contextKey(messageContext(store, a));
  return store.messages?.find(m => m.appointmentId === a.id && m.kind === kind && contextKey(m.context) === context);
}
export function appointmentMessage(context: MessageContext, kind: MessageKind, templates?: Partial<MessageTemplates>): string { return renderMessage(context, templates?.[kind] ?? DEFAULT_TEMPLATES[kind]); }
export function whatsappLink(phone: string, text: string): string | null {
  const number = whatsappNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null;
}
export function saoPauloNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)?.value ?? "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}` };
}
export function pendingReminders(store: Store, now = new Date()) {
  const current = saoPauloNow(now);
  return store.appointments.filter(a => a.status === "scheduled" && !a.timeUnknown && `${a.date}T${a.time}` >= `${current.date}T${current.time}` && `${addDays(a.date, -1)}T${store.notifications?.time??"07:00"}` <= `${current.date}T${current.time}` && !messageReceipt(store, a, "reminder")).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
}
