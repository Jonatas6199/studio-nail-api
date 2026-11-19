import { todayISO, type Appointment, type Client, type ReturnContext, type Store } from "./model";

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const absenceTone = (days: number) => days <= 20 ? "blue" : days <= 25 ? "yellow" : "red";
export const intervalTone = (days: number) => days <= 21 ? "green" : days <= 25 ? "yellow" : "red";
export const activeClients = (store: Store) => store.clients.filter(c => !c.deletedAt);
export function futureAppointments(store: Store, clientId: string, today = todayISO(), time = "00:00") {
  return store.appointments.filter(a => a.clientId === clientId && a.status === "scheduled" && (a.date > today || a.date === today && (a.timeUnknown || a.time >= time))).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
}
export function completedVisits(store: Store, clientId: string, today = todayISO()) {
  return store.appointments.filter(a => a.clientId === clientId && a.status === "completed" && a.date <= today).sort((a, b) => `${b.date}${b.time}${b.id}`.localeCompare(`${a.date}${a.time}${a.id}`));
}
export type ClientReturn = { client: Client; last: Appointment; days: number };
export function clientReturns(store: Store, today = todayISO(), time = "00:00") {
  const waiting: ClientReturn[] = [], inactive: ClientReturn[] = [];
  for (const client of activeClients(store)) {
    const last = completedVisits(store, client.id, today)[0];
    if (!last || futureAppointments(store, client.id, today, time).length) continue;
    const days = daysBetween(last.date, today), entry = { client, last, days };
    if (days >= 15) waiting.push(entry);
    if (days > (store.retention?.inactiveAfterDays ?? 26)) inactive.push(entry);
  }
  const order = (a: ClientReturn, b: ClientReturn) => b.days - a.days || a.client.name.localeCompare(b.client.name, "pt-BR");
  const followups = [...new Map([...waiting, ...inactive].map(entry => [entry.client.id, entry])).values()].sort(order);
  return { waiting: waiting.sort(order), inactive: inactive.sort(order), followups };
}
export function frequentClients(store: Store, since = "", today = todayISO()) {
  return activeClients(store).map(client => {
    const visits = completedVisits(store, client.id, today).filter(a => a.date >= since);
    const average = visits.length > 1 ? Math.round(daysBetween(visits[visits.length - 1].date, visits[0].date) / (visits.length - 1)) : null;
    return { client, count: visits.length, last: visits[0], average };
  }).filter(row => row.count > 0).sort((a, b) => b.count - a.count || a.client.name.localeCompare(b.client.name, "pt-BR"));
}
export function nearbyVisits(store: Store, clientId: string, date: string, excludeId: string) {
  const visits = store.appointments.filter(a => a.clientId === clientId && a.id !== excludeId && ["completed", "scheduled"].includes(a.status));
  const before = visits.filter(a => a.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0];
  const after = visits.filter(a => a.date > date).sort((a, b) => a.date.localeCompare(b.date))[0];
  return [before, after].filter((a): a is Appointment => !!a && Math.abs(daysBetween(a.date, date)) < 20).map(appointment => ({ appointment, days: Math.abs(daysBetween(appointment.date, date)) }));
}
export function returnContext(store: Store, entry: ClientReturn): ReturnContext {
  return { client: entry.client.name, phone: entry.client.phone, date: entry.last.date, procedures: entry.last.procedures.map(p => p.name), business: store.business.name };
}
export function returnReceipt(store: Store, entry: ClientReturn) {
  const context = returnContext(store, entry);
  const key = (c: ReturnContext) => JSON.stringify([c.client, c.phone, c.date, c.procedures, c.business]);
  return store.returnMessages?.find(m => m.clientId === entry.client.id && m.appointmentId === entry.last.id && key(m.context) === key(context));
}
