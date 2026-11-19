import type {PersonalEvent} from './model';
import {localInstant} from './personal-events';

export type GoogleItem={id?:string;status?:string;summary?:string;htmlLink?:string;transparency?:string;start?:{date?:string;dateTime?:string};end?:{date?:string;dateTime?:string}};
export function importedGoogleEvent(item:GoogleItem,calendarId:string,calendarName:string):Omit<PersonalEvent,'id'>&{googleId:string;calendarId:string}|null {
 if(!item.id||item.status==='cancelled'||item.transparency==='transparent')return null;
 const allDay=!!item.start?.date,start=item.start?.date?localInstant(item.start.date):item.start?.dateTime,end=item.end?.date?localInstant(item.end.date):item.end?.dateTime;
 if(!start||!end||!Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end))||Date.parse(end)<=Date.parse(start))return null;
 let url:string|undefined;try{const parsed=new URL(item.htmlLink??'');if(parsed.protocol==='https:'&&['calendar.google.com','www.google.com'].includes(parsed.hostname)&&!parsed.username&&!parsed.password)url=parsed.href;}catch{}
 return {googleId:item.id,calendarId,title:(item.summary?.trim()||'Compromisso pessoal').slice(0,120),start:new Date(start).toISOString(),end:new Date(end).toISOString(),allDay,source:'google',calendarName,...(url?{url}:{})};
}
