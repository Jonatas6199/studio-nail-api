import { addDays, type Appointment, type PersonalEvent, type Store } from "./model";

export const localInstant=(date:string,time="00:00")=>`${date}T${time}:00-03:00`;
export function personalEntries(store:Store,date:string) {
  const start=Date.parse(localInstant(date)),end=Date.parse(localInstant(addDays(date,1)));
  const clock=(instant:number)=>new Intl.DateTimeFormat("en-GB",{timeZone:"America/Sao_Paulo",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(instant));
  return (store.personalEvents??[]).filter(e=>Date.parse(e.start)<end&&Date.parse(e.end)>start).map(event=>({event,time:clock(Math.max(start,Date.parse(event.start))),endTime:Date.parse(event.end)>=end?"24:00":clock(Date.parse(event.end))}));
}
export function personalConflicts(store:Store,appointment:Pick<Appointment,"date"|"time"|"duration"|"timeUnknown">) {
  if(appointment.timeUnknown)return [];
  const start=Date.parse(localInstant(appointment.date,appointment.time)),end=start+appointment.duration*60000;
  return (store.personalEvents??[]).filter(event=>Date.parse(event.start)<end&&Date.parse(event.end)>start);
}
export function restoreAvailability(store:Store,appointment:Appointment):Store["availability"] {
  if(appointment.timeUnknown)return store.availability;
  return {...store.availability,[appointment.date]:[...new Set([...(store.availability[appointment.date]??[]),appointment.time])].sort()};
}
