import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monthlySummary,monthlySummaryTotals} from '../src/lib/calendar';
import {createDemo,type Appointment} from '../src/lib/model';

function fixture(){const s=createDemo('2026-12-01');s.appointments=[];s.payments=[];s.refunds=[];return s;}
const sample=createDemo('2026-12-01').appointments[0];
const visit=(id:string,clientId:string,date:string,status:Appointment['status']):Appointment=>({...sample,id,clientId,date,status});
test('monthly counts distinguish appointments from unique clients and include pending bookings',()=>{
 const s=fixture();s.appointments=[visit('a','one','2026-12-01','completed'),visit('b','one','2026-12-08','completed'),visit('c','one','2026-12-20','scheduled'),visit('d','two','2026-12-28','scheduled'),visit('e','three','2026-12-02','cancelled'),visit('f','four','2026-12-03','absent')];
 assert.deepEqual(monthlySummary(s),[{month:'2026-12',completed:2,booked:4,completedClients:1,bookedClients:2,received:0,refunded:0}]);
});
test('period totals deduplicate clients across months and respect the selected year',()=>{
 const s=fixture();s.appointments=[visit('a','one','2026-11-01','completed'),visit('b','two','2026-11-02','scheduled'),visit('c','one','2026-12-01','scheduled'),visit('d','three','2026-12-02','completed'),visit('e','four','2027-01-01','scheduled')];
 assert.deepEqual(monthlySummaryTotals(s,'2026'),{completed:2,booked:4,completedClients:2,bookedClients:3,received:0,refunded:0});
 assert.equal(monthlySummaryTotals(s).bookedClients,4);assert.equal(monthlySummaryTotals(s,'2027').completedClients,0);
 assert.deepEqual(monthlySummary(s).map(r=>[r.month,r.completedClients,r.bookedClients]),[['2026-11',1,2],['2026-12',1,2],['2027-01',0,1]]);
});
test('booking-only and finance-only months appear with zero completed counts and preserve payment dates',()=>{
 const s=fixture();s.appointments=[visit('a','one','2026-12-01','scheduled')];s.payments=[{id:'p',appointmentId:'a',amount:7000,date:'2026-11-01',kind:'deposit',method:'Pix'}];s.refunds=[{id:'r',appointmentId:'a',clientName:'One',amount:1000,date:'2027-01-01',method:'Pix'}];
 assert.deepEqual(monthlySummary(s).map(r=>[r.month,r.completed,r.booked,r.completedClients,r.bookedClients,r.received,r.refunded]),[['2026-11',0,0,0,0,7000,0],['2026-12',0,1,0,1,0,0],['2027-01',0,0,0,0,0,1000]]);
 assert.deepEqual(monthlySummaryTotals(s,'2028'),{completed:0,booked:0,completedClients:0,bookedClients:0,received:0,refunded:0});
});
