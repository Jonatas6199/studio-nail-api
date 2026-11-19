"use client";
import {useState} from "react";
import {CalendarDays,Check,Trash2} from "lucide-react";
import {addDays,formatDate,uid,type PersonalEvent} from "@/lib/model";
import {localInstant} from "@/lib/personal-events";
import {saoPauloNow} from "@/lib/whatsapp";
import {DateField} from "./date-field";
import {Button} from "./ui";

export function PersonalEventEditor({date,event,onSave,onDelete,onClose}:{date:string;event?:PersonalEvent;onSave:(event:{id:string;title:string;start:string;end:string;allDay:boolean})=>Promise<boolean>;onDelete:(id:string)=>Promise<boolean>;onClose:()=>void}) {
  const first=event?saoPauloNow(new Date(event.start)):{date,time:"12:00"},last=event?saoPauloNow(new Date(event.end)):{date,time:"13:00"};
  const [id]=useState(()=>event?.id??uid()),[title,setTitle]=useState(event?.title??""),[day,setDay]=useState(first.date),[endDay,setEndDay]=useState(event?.allDay?addDays(last.date,-1):last.date),[start,setStart]=useState(first.time),[end,setEnd]=useState(last.time),[allDay,setAllDay]=useState(event?.allDay??false),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  if(event?.source==="google")return <div className="editor-form"><p className="info-box"><CalendarDays size={18}/> {event.title}</p><p>{formatDate(first.date)} · {event.allDay?"Dia inteiro":`${first.time} até ${last.time}`}</p><p className="form-hint">Importado de {event.calendarName??"Google Agenda"}. Altere esse compromisso no Google e use Atualizar compromissos nas Configurações para trazê-lo novamente.</p><a className="button button-secondary" href={event.url??"https://calendar.google.com"} target="_blank" rel="noopener noreferrer">Abrir Google Agenda</a><Button onClick={onClose}>Fechar</Button></div>;
  return <form className="editor-form" onSubmit={async e=>{e.preventDefault();const from=localInstant(day,allDay?"00:00":start),to=localInstant(allDay?addDays(endDay,1):endDay,allDay?"00:00":end);if(Date.parse(to)<=Date.parse(from)){setError("O término precisa ser posterior ao início.");return;}setBusy(true);setError("");try{if(!await onSave({id,title:title.trim(),start:from,end:to,allDay}))setError("Não foi possível salvar o compromisso.");}finally{setBusy(false);}}}>
    <label>Compromisso<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Consulta, compromisso de família…"/></label>
    <label className="checkbox-label"><input type="checkbox" checked={allDay} onChange={e=>setAllDay(e.target.checked)}/>Dia inteiro</label>
    <div className="form-grid"><DateField label="Data de início" value={day} onChange={value=>{if(endDay===day)setEndDay(value);setDay(value);}}/><DateField label="Data de término" value={endDay} onChange={setEndDay}/></div>
    {!allDay&&<div className="form-grid"><label>Início<input type="time" required value={start} onInput={e=>setStart(e.currentTarget.value)} onChange={e=>setStart(e.target.value)}/></label><label>Término<input type="time" required value={end} onInput={e=>setEnd(e.currentTarget.value)} onChange={e=>setEnd(e.target.value)}/></label></div>}
    <p className="form-hint">Este compromisso ficará na agenda em laranja. Ao marcar uma cliente nesse período, você verá um aviso de conflito.</p>
    {error&&<p className="form-error" role="alert">{error}</p>}<div className="form-footer"><Button variant="secondary" onClick={onClose} disabled={busy}>Voltar</Button><Button type="submit" icon={Check} disabled={busy}>Salvar compromisso</Button></div>
    {event&&<div className="danger-zone">{confirm?<><p>Remover este compromisso pessoal?</p><Button variant="danger" disabled={busy} icon={Trash2} onClick={async()=>{setBusy(true);try{await onDelete(id);}finally{setBusy(false);}}}>Confirmar exclusão</Button></>:<Button variant="ghost" icon={Trash2} onClick={()=>setConfirm(true)}>Excluir compromisso</Button>}</div>}
  </form>;
}
