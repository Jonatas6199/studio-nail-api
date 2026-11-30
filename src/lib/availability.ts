import type {Store} from './model';

// Preserve only cancelled starts that still exist in the current availability.
// A deliberate removal in Ajustar dia/calendar must remain removed on later copies.
export function replaceWeeklyAvailability(store:Store,replacements:Store['availability']):Store['availability'] {
 const next={...store.availability};
 for(const [date,times] of Object.entries(replacements)){
  const current=new Set(store.availability[date]??[]);
  const released=store.appointments.filter(a=>a.date===date&&a.status==='cancelled'&&!a.timeUnknown&&current.has(a.time)).map(a=>a.time);
  next[date]=[...new Set([...times,...released])].sort();
 }
 return next;
}
