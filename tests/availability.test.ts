import {test} from 'node:test';
import assert from 'node:assert/strict';
import {replaceWeeklyAvailability} from '../src/lib/availability';
import {createDemo,type Appointment} from '../src/lib/model';
import {calendarEntries} from '../src/lib/calendar';

const date='2026-12-11';
function fixture(){const s=createDemo(date);s.appointments=[{...s.appointments[1],id:'cancelled',date,time:'19:00',status:'cancelled'}];s.availability={[date]:['11:00','15:00','19:00']};return s;}
test('applying a weekly template or copying a week keeps cancelled starts and other days unchanged',()=>{
 const s=fixture();s.availability['2026-12-12']=['10:00'];
 for(const times of [['09:00','13:00'],[]]){
  const next=replaceWeeklyAvailability(s,{[date]:times});assert.deepEqual(next[date],[...times,'19:00']);
  assert.deepEqual(next['2026-12-12'],['10:00']);assert.deepEqual(s.availability[date],['11:00','15:00','19:00']);
 }
});
test('a start explicitly removed in the calendar or day editor stays removed on subsequent weekly changes',()=>{
 const s=fixture();s.availability[date]=['11:00','15:00'];
 assert.deepEqual(replaceWeeklyAvailability(s,{[date]:['09:00','13:00']})[date],['09:00','13:00']);
});
test('weekly changes do not invent unknown, absent, active or other-day starts and deduplicate cancelled ones',()=>{
 const s=fixture(),a=s.appointments[0];s.appointments.push({...a,id:'same'},...([{time:'00:00',timeUnknown:true},{time:'18:00',status:'scheduled'},{time:'17:00',status:'absent'},{time:'16:00',date:'2026-12-12'}] as Partial<Appointment>[]).map((item,i)=>({...a,id:String(i),...item})));s.availability[date].push('00:00','18:00','17:00','16:00');
 assert.deepEqual(replaceWeeklyAvailability(s,{[date]:['20:00','19:00','09:00']})[date],['09:00','19:00','20:00']);
});
test('a preserved cancelled start appears free in the admin calendar unless another booking occupies it',()=>{
 const s=fixture();s.availability=replaceWeeklyAvailability(s,{[date]:['11:00','15:00']});
 assert(calendarEntries(s,date,[]).some(e=>e.kind==='free'&&e.time==='19:00'));
 s.appointments.push({...s.appointments[0],id:'active',status:'scheduled'});
 assert(!calendarEntries(s,date,s.appointments).some(e=>e.kind==='free'&&e.time==='19:00'));
});
