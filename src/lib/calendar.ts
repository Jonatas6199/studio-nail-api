import { personalEntries,personalConflicts } from "./personal-events";
import { addDays, clockTime, conflicts, dateObject, isoDate, minutes, type Appointment, type PersonalEvent, type Store } from "./model";

export function shiftMonth(date: string, delta: number) { const d=dateObject(`${date.slice(0,7)}-01`); d.setMonth(d.getMonth()+delta); return isoDate(d); }
export function monthDates(date: string) { const first=`${date.slice(0,7)}-01`, offset=(dateObject(first).getDay()+6)%7; return Array.from({length:42},(_,i)=>addDays(first,i-offset)); }
export function appointmentGaps(appointments: Appointment[],personal:{time:string;endTime:string}[] = []) {
  const active=appointments.filter(a=>!a.timeUnknown&&["scheduled","completed"].includes(a.status)).sort((a,b)=>a.time.localeCompare(b.time));
  if(active.length>1){const first=minutes(active[0].time),last=Math.max(...active.map(a=>minutes(a.time)+a.duration));for(const event of personal){const start=Math.max(first,minutes(event.time)),end=Math.min(last,minutes(event.endTime));if(end>start)active.push({time:clockTime(start),duration:end-start} as Appointment);}active.sort((a,b)=>a.time.localeCompare(b.time));}
  const gaps:{time:string;end:string;duration:number}[]=[];let end:number|undefined;
  for(const a of active){const start=minutes(a.time);if(end!==undefined&&start>end)gaps.push({time:clockTime(end),end:a.time,duration:start-end});end=Math.max(end??0,start+a.duration);}
  return gaps;
}
export type CalendarEntry = {kind:"personal";time:string;key:string;endTime:string;event:PersonalEvent} | {kind:"appointment";time:string;key:string;appointment:Appointment} | {kind:"free";time:string;key:string} | {kind:"gap";time:string;key:string;end:string;duration:number};
export function calendarEntries(store: Store,date: string,visible: Appointment[],showFree=true):CalendarEntry[]{
  const appts=visible.filter(a=>a.date===date);
  const personal=personalEntries(store,date);
  const entries:CalendarEntry[]=appts.map(a=>({kind:"appointment",time:a.timeUnknown?"99:99":a.time,key:a.id,appointment:a}));
  entries.push(...personal.map(e=>({kind:"personal" as const,...e,key:`personal-${e.event.id}`})));
  if(showFree){
    for(const time of store.availability[date]??[])if(!conflicts(store,{id:"free",date,time,duration:1}).length&&!personalConflicts(store,{date,time,duration:1}).length)entries.push({kind:"free",time,key:`free-${time}`});
    for(const gap of appointmentGaps(store.appointments.filter(a=>a.date===date),personal))entries.push({kind:"gap",...gap,key:`gap-${gap.time}`});
  }
  const rank={personal:0,appointment:1,gap:2,free:3};
  return entries.sort((a,b)=>a.time.localeCompare(b.time)||rank[a.kind]-rank[b.kind]||a.key.localeCompare(b.key));
}

export function monthlySummary(store:Store,year="all") {
  const rows=new Map<string,{month:string;completed:number;booked:number;received:number;refunded:number;completedClients:Set<string>;bookedClients:Set<string>}>();
  const get=(date:string)=>{const month=date.slice(0,7);if(year!=="all"&&!month.startsWith(`${year}-`))return null;if(!rows.has(month))rows.set(month,{month,completed:0,booked:0,received:0,refunded:0,completedClients:new Set(),bookedClients:new Set()});return rows.get(month)!;};
  for(const a of store.appointments)if(a.status==="completed"||a.status==="scheduled"){const row=get(a.date);if(row){row.booked++;row.bookedClients.add(a.clientId);if(a.status==="completed"){row.completed++;row.completedClients.add(a.clientId);}}}
  for(const p of store.payments){if(p.amount<=0)continue;const row=get(p.date);if(row)row.received+=p.amount;}
  for(const refund of store.refunds??[]){const row=get(refund.date);if(row)row.refunded+=refund.amount;}
  return [...rows.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(r=>({...r,completedClients:r.completedClients.size,bookedClients:r.bookedClients.size}));
}

export function monthlySummaryTotals(store:Store,year="all",rows=monthlySummary(store,year)) {
 const completedClients=new Set<string>(),bookedClients=new Set<string>();
 for(const a of store.appointments)if((year==='all'||a.date.startsWith(`${year}-`))&&(a.status==='scheduled'||a.status==='completed')){bookedClients.add(a.clientId);if(a.status==='completed')completedClients.add(a.clientId);}
 return {...rows.reduce((t,r)=>({completed:t.completed+r.completed,booked:t.booked+r.booked,received:t.received+r.received,refunded:t.refunded+r.refunded}),{completed:0,booked:0,received:0,refunded:0}),completedClients:completedClients.size,bookedClients:bookedClients.size};
}
