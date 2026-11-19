import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemo,type PersonalEvent} from '../src/lib/model';
import {calendarEntries} from '../src/lib/calendar';
import {localInstant,personalEntries,personalConflicts,restoreAvailability} from '../src/lib/personal-events';
import {importedGoogleEvent} from '../src/lib/google-calendar';
import {decryptGoogle,encryptGoogle,sameGoogleState} from '../src/lib/google-crypto';
import {WorkspaceEvents} from '../src/lib/workspace-events';
import {defaultReceiptDate} from '../src/lib/receipt-date';
import {pendingReminders} from '../src/lib/whatsapp';

const event=(overrides:Partial<PersonalEvent>={}):PersonalEvent=>({id:'personal',title:'Consulta',start:localInstant('2026-11-19','12:30'),end:localInstant('2026-11-19','13:00'),allDay:false,source:'manual',...overrides});
test('personal events clip to each local day, exclude the all-day end and preserve midnight boundaries',()=>{
 const s=createDemo('2026-11-19');s.personalEvents=[event({start:localInstant('2026-11-18','23:30'),end:localInstant('2026-11-19','00:30')}),event({id:'all',allDay:true,start:localInstant('2026-11-19'),end:localInstant('2026-11-20')})];
 assert.deepEqual(personalEntries(s,'2026-11-18').map(e=>[e.time,e.endTime]),[['23:30','24:00']]);
 assert.deepEqual(personalEntries(s,'2026-11-19').map(e=>[e.time,e.endTime]),[['00:00','00:30'],['00:00','24:00']]);
 assert.equal(personalEntries(s,'2026-11-20').length,0);
 assert.equal(personalConflicts(s,{date:'2026-11-19',time:'16:00',duration:60}).length,1);
 assert.equal(personalConflicts(s,{date:'2026-11-19',time:'00:00',duration:60,timeUnknown:true}).length,0);
});
test('calendar orders personal events, hides occupied starts and splits free intervals around them',()=>{
 const s=createDemo('2026-11-19'),base=s.appointments[0];
 s.appointments=[{...base,id:'a',date:'2026-11-19',time:'09:00',duration:180,status:'scheduled'},{...base,id:'b',date:'2026-11-19',time:'14:00',duration:60,status:'scheduled'}];
 s.personalEvents=[event()];s.availability['2026-11-19']=['12:00','12:30','13:00','15:00'];
 const entries=calendarEntries(s,'2026-11-19',s.appointments);
 assert.deepEqual(entries.filter(e=>e.kind==='free').map(e=>e.time),['12:00','13:00','15:00']);
 assert.deepEqual(entries.filter(e=>e.kind==='gap').map(e=>[e.time,e.duration]),[['12:00',30],['13:00',60]]);
 assert.equal(personalConflicts(s,{date:'2026-11-19',time:'13:00',duration:60}).length,0);
 assert.equal(personalConflicts(s,{date:'2026-11-19',time:'12:00',duration:31}).length,1);
 assert.equal(calendarEntries(s,'2026-11-19',[],false)[0].kind,'personal');
});
test('restoring a cancelled start keeps existing availability sorted without inventing unknown starts',()=>{
 const s=createDemo('2026-11-19'),a={...s.appointments[0],date:'2026-11-19',time:'19:00'};
 s.availability[a.date]=['20:00','09:00'];s.availability=restoreAvailability(s,a);
 assert.deepEqual(s.availability[a.date],['09:00','19:00','20:00']);
 assert.deepEqual(restoreAvailability(s,a),s.availability);
 assert.equal(restoreAvailability(s,{...a,timeUnknown:true}),s.availability);
});
test('Google import expands only supplied instances and handles all-day dates, cancelled/free events and safe links',()=>{
 const item={id:'series_20261119',summary:'Consulta',start:{dateTime:'2026-11-19T12:30:00-03:00'},end:{dateTime:'2026-11-19T13:00:00-03:00'},htmlLink:'https://calendar.google.com/calendar/event?eid=123'};
 const imported=importedGoogleEvent(item,'cal','Pessoal')!;
 assert.equal(imported.googleId,item.id);assert.equal(imported.start,'2026-11-19T15:30:00.000Z');assert.equal(imported.source,'google');assert.equal(imported.calendarName,'Pessoal');assert.ok(imported.url);
 for(const htmlLink of ['javascript:alert(1)','https://calendar.google.com.evil.test/event','https://user@calendar.google.com/event'])assert.equal(importedGoogleEvent({...item,htmlLink},'cal','Pessoal')?.url,undefined);
 for(const override of [{status:'cancelled'},{transparency:'transparent'},{start:{dateTime:'bad'}},{end:item.start}])assert.equal(importedGoogleEvent({...item,...override},'cal','Pessoal'),null);
 const all=importedGoogleEvent({...item,summary:' ',start:{date:'2026-11-19'},end:{date:'2026-11-20'}},'cal','Pessoal')!;
 assert.equal(all.allDay,true);assert.equal(all.start,'2026-11-19T03:00:00.000Z');assert.equal(all.end,'2026-11-20T03:00:00.000Z');assert.equal(all.title,'Compromisso pessoal');
});
test('encrypted Google credentials resist tampering and state checks reject missing or unequal values',()=>{
 const value={refresh_token:'test-only',owner:'owner'},cipher=encryptGoogle(value,'secret-for-test');
 assert.deepEqual(decryptGoogle(cipher,'secret-for-test'),value);assert.notEqual(encryptGoogle(value,'secret-for-test'),cipher);
 assert.throws(()=>decryptGoogle(cipher,'other-secret'));
 const bytes=Buffer.from(cipher,'base64url');bytes[bytes.length-1]^=1;assert.throws(()=>decryptGoogle(bytes.toString('base64url'),'secret-for-test'));
 assert.throws(()=>decryptGoogle('bad','secret-for-test'));assert.equal(sameGoogleState('a','a'),true);
 for(const [a,b] of [['',''],['a','b'],['a','aa']])assert.equal(sameGoogleState(a,b),false);
});
test('device notifications isolate owners, clean up subscriptions and tolerate broken connections',()=>{
 const hub=new WorkspaceEvents(),one:number[]=[],two:number[]=[];
 const stop=hub.subscribe('one',r=>one.push(r));hub.subscribe('two',r=>two.push(r));hub.subscribe('one',()=>{throw new Error('closed');});
 hub.publish('one',4);assert.deepEqual(one,[4]);assert.deepEqual(two,[]);hub.publish('one',NaN);assert.deepEqual(one,[4]);
 stop();hub.publish('one',5);assert.deepEqual(one,[4]);hub.publish('two',2);assert.deepEqual(two,[2]);
 const exits=Array.from({length:20},()=>hub.subscribe('limit',()=>{}));assert.throws(()=>hub.subscribe('limit',()=>{}),/TOO_MANY_CONNECTIONS/);exits[0]();assert.doesNotThrow(()=>hub.subscribe('limit',()=>{}));
});
test('deposits default to the appointment date while other receipts use today',()=>{
 assert.equal(defaultReceiptDate('deposit','2026-12-12','2026-11-19'),'2026-12-12');assert.equal(defaultReceiptDate('balance','2026-12-12','2026-11-19'),'2026-11-19');
});
test('reminder time is configurable while remaining one day before the appointment',()=>{
 const s=createDemo('2026-11-19');s.appointments=[{...s.appointments[0],date:'2026-11-20',time:'15:00',status:'scheduled'}];s.notifications={time:'08:35'};
 assert.equal(pendingReminders(s,new Date('2026-11-19T11:34:59Z')).length,0);assert.equal(pendingReminders(s,new Date('2026-11-19T11:35:00Z')).length,1);
 assert.equal(pendingReminders(s,new Date('2026-11-20T19:00:00Z')).length,0);
});
