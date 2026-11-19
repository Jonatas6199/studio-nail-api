import { todayISO, type Payment } from "./model";

export function defaultReceiptDate(kind:Payment["kind"],appointmentDate:string,today=todayISO()) {
  return kind==="deposit"?appointmentDate:today;
}
