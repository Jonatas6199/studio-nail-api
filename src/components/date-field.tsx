"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { DayPicker } from "@daypicker/react";
import { ptBR } from "@daypicker/react/locale";
import { dateObject, isoDate, todayISO } from "@/lib/model";

function parsedDate(text: string) {
  const match=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if(!match)return null;
  const iso=`${match[3]}-${match[2]}-${match[1]}`, date=dateObject(iso);
  return Number.isFinite(date.getTime())&&isoDate(date)===iso?iso:null;
}
const display=(value:string)=>value.split("-").reverse().join("/");

export function DateField({value,onChange,label="Data"}:{value:string;onChange:(date:string)=>void;label?:string}) {
  const id=useId(),root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null);
  const [native,setNative]=useState(true),[open,setOpen]=useState(false),[text,setText]=useState(display(value)),[month,setMonth]=useState(()=>dateObject(value));
  useEffect(()=>{setNative(/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);},[]);
  useEffect(()=>{setText(display(value));setMonth(dateObject(value));},[value]);
  useEffect(()=>{if(!native)input.current?.setCustomValidity(parsedDate(text)?"":"Informe uma data válida no formato dia/mês/ano.");},[native,text]);
  useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();setOpen(false);input.current?.focus();}};document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape,true);return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape,true);};},[open]);
  if(native)return <label>{label}<input type="date" required value={value} onInput={e=>onChange(e.currentTarget.value)} onChange={e=>onChange(e.target.value)}/></label>;
  function select(date:Date|undefined){if(date){onChange(isoDate(date));setOpen(false);input.current?.focus();}}
  return <div className="appointment-date-field" ref={root}>
    <label htmlFor={id}>{label}</label><div className="date-field-input"><input ref={input} id={id} type="text" inputMode="numeric" placeholder="dd/mm/aaaa" required maxLength={10} value={text} onChange={e=>{const next=e.target.value;setText(next);const parsed=parsedDate(next);if(parsed)onChange(parsed);}}/><button type="button" aria-label={`Abrir calendário: ${label}`} aria-expanded={open} aria-controls={`${id}-calendar`} onClick={()=>setOpen(v=>!v)}><CalendarDays size={18}/></button></div>
    {open&&<div className="date-field-popover" id={`${id}-calendar`} role="dialog" aria-label={`Escolher ${label.toLocaleLowerCase("pt-BR")}`}><DayPicker mode="single" required selected={dateObject(value)} onSelect={select} month={month} onMonthChange={setMonth} locale={ptBR} weekStartsOn={1} showOutsideDays captionLayout="dropdown" navLayout="after" startMonth={new Date(2000,0)} endMonth={new Date(2100,11)}/><button type="button" className="date-field-today" onClick={()=>select(dateObject(todayISO()))}>Hoje</button></div>}
  </div>;
}
