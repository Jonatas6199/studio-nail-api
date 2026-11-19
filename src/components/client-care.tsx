"use client";
import { useState, type ReactNode } from "react";
import { Check, Copy, MessageCircle, RotateCcw, ChevronRight, Users, CalendarClock, Archive } from "lucide-react";
import { addDays, formatDate, initials, type Client, type IntervalContext, type ReturnContext, type Store } from "@/lib/model";
import { absenceTone, clientFollowupLists, frequentClients, intervalContext, intervalReceipt, returnContext, returnReceipt, type ArchivedFollowup, type ClientReturn, type LongInterval } from "@/lib/retention";
import { DEFAULT_TEMPLATES, renderIntervalMessage, renderReturnMessage } from "@/lib/message-templates";
import { whatsappLink, whatsappNumber } from "@/lib/whatsapp";
import { Button, EmptyState } from "./ui";

export function ClientCare({ store, today, time, onClient, onMessage, onInterval, onRestore, compact = false }: { store: Store; today: string; time: string; onClient: (c: Client) => void; onMessage: (entry: ClientReturn) => void; onInterval: (entry: LongInterval) => void; onRestore: (row: ArchivedFollowup) => Promise<boolean>; compact?: boolean }) {
  const {pendingReturns:followups,pendingIntervals:longIntervals,archived}=clientFollowupLists(store,today,time);
  const [restoring,setRestoring]=useState("");
  return <div className={compact ? "care-panels compact-care unified-care-wrapper" : "care-panels unified-care-wrapper"}>
    <section className={compact ? "care-section unified-care" : "panel care-section unified-care"} aria-label="Clientes sem retorno marcado"><div className="care-heading"><h2>Retornos a combinar</h2><span className="subtle-badge">{followups.length}</span></div><p>Clientes sem próximo horário marcado. Prepare uma mensagem para combinar o retorno.</p>
      {followups.length ? <div className="care-list">{followups.map(entry => <article className="care-row" key={entry.client.id}>
        <button className="care-client" onClick={() => onClient(entry.client)}><span className={`avatar ${entry.client.color}`}>{initials(entry.client.name)}</span><span><strong>{entry.client.name}</strong><span className={`absence-badge ${absenceTone(entry.days)}`}>{entry.days} {entry.days === 1 ? "dia" : "dias"} sem atendimento</span><small>{entry.days > (store.retention?.inactiveAfterDays ?? 26) && "Ausência prolongada · "}Último: {formatDate(entry.last.date, { day: "2-digit", month: "2-digit", year: "numeric" })}</small><small>{entry.last.procedures.map(p => p.name).join(" + ")}</small></span><ChevronRight size={15} /></button>
        <Button variant="secondary" icon={MessageCircle} onClick={() => onMessage(entry)}>{returnReceipt(store, entry) ? "Ver mensagem de retorno" : "Preparar retorno"}</Button>
      </article>)}</div> : <p className="care-empty">Nenhuma cliente com retorno pendente nesse prazo.</p>}
    </section>
    <section className={compact ? "care-section unified-care long-interval-care" : "panel care-section unified-care long-interval-care"} aria-label="Clientes com intervalo longo entre atendimentos"><div className="care-heading"><h2><CalendarClock size={19}/>Retornos com intervalo longo</h2><span className="subtle-badge">{longIntervals.length}</span></div><p>Já têm horário marcado, mas o próximo atendimento está a mais de {store.retention?.longIntervalDays ?? 25} dias do último realizado.</p>
      {longIntervals.length ? <div className="care-list">{longIntervals.map(entry => <article className="care-row" key={entry.client.id}>
        <button className="care-client" onClick={() => onClient(entry.client)}><span className={`avatar ${entry.client.color}`}>{initials(entry.client.name)}</span><span><strong>{entry.client.name}</strong><span className="absence-badge interval-gap-badge">{entry.interval} dias entre atendimentos</span><small>Último realizado: {formatDate(entry.last.date, {day:"2-digit",month:"2-digit",year:"numeric"})}</small><small>Próximo marcado: {formatDate(entry.next.date, {day:"2-digit",month:"2-digit",year:"numeric"})} · {entry.next.timeUnknown ? "horário a definir" : entry.next.time}</small><small>{entry.next.procedures.map(p => p.name).join(" + ")}</small></span><ChevronRight size={15}/></button>
        <Button variant="secondary" icon={MessageCircle} onClick={() => onInterval(entry)}>{intervalReceipt(store, entry) ? "Ver convite de atendimento" : "Sugerir atendimento no intervalo"}</Button>
      </article>)}</div> : <p className="care-empty">Nenhum retorno marcado com intervalo acima de {store.retention?.longIntervalDays ?? 25} dias.</p>}
    </section>
    <details className={compact?"care-section archived-care":"panel care-section archived-care"}><summary><span><Archive size={18}/>Arquivadas</span><span className="subtle-badge">{archived.length}</span></summary><p>Avisos que você marcou como enviados. As fichas das clientes continuam ativas. Um novo atendimento ou mudança de horário pode gerar outro aviso.</p>
      {archived.length?<div className="care-list">{archived.map(row=><article className="care-row" key={`${row.kind}-${row.entry.client.id}`}><button className="care-client" onClick={()=>onClient(row.entry.client)}><span className={`avatar ${row.entry.client.color}`}>{initials(row.entry.client.name)}</span><span><strong>{row.entry.client.name}</strong><small>{row.kind==="return"?"Sem retorno marcado":"Intervalo longo"} · {row.kind==="interval"?row.entry.interval:row.entry.days} dias</small><small>Você marcou como enviada em {new Date(row.sentAt).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"})}</small></span><ChevronRight size={15}/></button><div className="message-actions"><Button variant="secondary" icon={MessageCircle} onClick={()=>row.kind==="return"?onMessage(row.entry):onInterval(row.entry)}>Ver mensagem</Button><Button variant="ghost" disabled={!!restoring} icon={RotateCcw} onClick={async()=>{setRestoring(`${row.kind}-${row.entry.client.id}`);try{await onRestore(row);}finally{setRestoring("");}}}>Desarquivar</Button></div></article>)}</div>:<p className="care-empty">Nenhum aviso arquivado.</p>}
    </details>
  </div>;
}

export function FrequentClients({ store, today, onClient }: { store: Store; today: string; onClient: (c: Client) => void }) {
  const [period, setPeriod] = useState("all");
  const since = period === "90" ? addDays(today, -90) : period === "year" ? `${today.slice(0, 4)}-01-01` : "";
  const ranking = frequentClients(store, since, today).slice(0, 10);
  return <section className="panel frequency-panel" aria-label="Clientes mais frequentes"><div className="panel-heading"><h2>Clientes mais frequentes</h2><label>Período<select value={period} onChange={e => setPeriod(e.target.value)}><option value="all">Todo o histórico</option><option value="90">Últimos 90 dias</option><option value="year">Este ano</option></select></label></div><p className="monthly-explanation">Ranking por atendimentos concluídos. Cancelamentos e exclusões ficam fora da contagem.</p>
    {ranking.length ? <div className="frequency-list">{ranking.map((row, i) => <button key={row.client.id} onClick={() => onClient(row.client)}><span className="ranking-position">{i + 1}</span><span><strong>{row.client.name}</strong><small>{row.average === null ? "Primeiro atendimento no período" : `Intervalo médio de ${row.average} dias`}</small></span><span className="subtle-badge">{row.count} {row.count === 1 ? "atendimento" : "atendimentos"}</span><ChevronRight size={15} /></button>)}</div> : <EmptyState icon={Users} title="Seu histórico começa aqui" text="As clientes aparecerão no ranking depois de concluir os atendimentos." />}
  </section>;
}

export function ReturnMessage({ store, entry, onSent }: { store: Store; entry: ClientReturn; onSent: (context: ReturnContext, sent: boolean) => Promise<boolean> }) {
  const context = returnContext(store, entry), standard = () => renderReturnMessage(context, entry.days, store.messageTemplates?.return ?? DEFAULT_TEMPLATES.return);
  return <FollowupMessage entry={entry} context={context} standard={standard} receipt={returnReceipt(store, entry)} onSent={sent => onSent(context, sent)} markLabel="Já enviei o convite de retorno" info={<>Último atendimento: {formatDate(entry.last.date)} · {entry.days} dias · {context.procedures.join(" + ")}</>}/>;
}

export function IntervalMessage({ store, entry, onSent }: { store: Store; entry: LongInterval; onSent: (context: IntervalContext, sent: boolean) => Promise<boolean> }) {
  const context = intervalContext(store, entry), standard = () => renderIntervalMessage(context, entry.days, store.messageTemplates?.longInterval ?? DEFAULT_TEMPLATES.longInterval);
  return <FollowupMessage entry={entry} context={context} standard={standard} receipt={intervalReceipt(store, entry)} onSent={sent => onSent(context, sent)} markLabel="Já enviei o convite de atendimento" info={<>Último realizado: {formatDate(entry.last.date)}<br/>Próximo marcado: {formatDate(entry.next.date)} · {entry.next.timeUnknown ? "horário a definir" : entry.next.time}<br/><strong>Intervalo de {entry.interval} dias entre os atendimentos.</strong></>}/>;
}

function FollowupMessage({ entry, context, standard, receipt, onSent, markLabel, info }: { entry: ClientReturn; context: ReturnContext; standard: () => string; receipt?: {sentAt: string}; onSent: (sent: boolean) => Promise<boolean>; markLabel: string; info: ReactNode }) {
  const [message, setMessage] = useState(standard); const [copied, setCopied] = useState(false); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const number = whatsappNumber(context.phone), link = number && message.trim() ? whatsappLink(context.phone, message) : null;
  async function mark(sent: boolean) { setBusy(true); setError(""); try { if (!await onSent(sent)) setError("Não foi possível atualizar a marcação de envio."); } finally { setBusy(false); } }
  return <div className="editor-form whatsapp-editor"><div className="message-recipient"><span className={`avatar ${entry.client.color}`}>{initials(entry.client.name)}</span><div><strong>{entry.client.name}</strong><small>{entry.client.phone || "Sem telefone cadastrado"}</small></div></div>
    <p className="info-box">{info}</p>
    {!number && <p className="warning-box">Preencha um telefone válido com DDD na ficha da cliente para abrir o WhatsApp.</p>}
    <label htmlFor="return-message">Mensagem para a cliente</label><textarea id="return-message" rows={11} maxLength={4000} value={message} onChange={e => { setMessage(e.target.value); setCopied(false); }} />
    <div className="message-actions">{link ? <a className="button button-primary" href={link} target="_blank" rel="noopener noreferrer"><MessageCircle size={17} />Abrir WhatsApp</a> : <Button disabled icon={MessageCircle}>Abrir WhatsApp</Button>}<Button variant="secondary" icon={copied ? Check : Copy} onClick={async () => { try { await navigator.clipboard.writeText(message); setCopied(true); setError(""); } catch { setError("Selecione e copie o texto pelo menu do celular."); } }}>{copied ? "Mensagem copiada" : "Copiar mensagem"}</Button></div>
    <p className="form-hint">Você revisa e envia dentro do WhatsApp. No iPhone, copie e cole no Business se o link abrir o pessoal.</p>
    {receipt ? <div className="message-sent"><span><Check size={16} />Você marcou como enviada em {new Date(receipt.sentAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.</span><Button variant="ghost" disabled={busy} onClick={() => void mark(false)}>Desfazer marcação</Button></div> : <Button variant="secondary" icon={Check} disabled={busy} onClick={() => void mark(true)}>{markLabel}</Button>}
    <Button variant="ghost" icon={RotateCcw} onClick={() => { setMessage(standard()); setCopied(false); }}>Restaurar mensagem padrão</Button>{error && <p role="alert" className="form-error">{error}</p>}
  </div>;
}

export function RetentionSettings({ days, longIntervalDays, onSave }: { days: number; longIntervalDays: number; onSave: (days: number, longIntervalDays: number) => Promise<boolean> }) {
  const [value, setValue] = useState(days), [intervalDays, setIntervalDays] = useState(longIntervalDays), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  return <form className="panel settings-card editor-form" onSubmit={async e => { e.preventDefault(); setBusy(true); setSaved(false); try { if (await onSave(value, intervalDays)) setSaved(true); } finally { setBusy(false); } }}><h2>Retorno das clientes</h2><p>O alerta de retorno a combinar aparece após 15 dias do atendimento concluído e desaparece quando houver um próximo horário marcado.</p><label>Avisar quando passar de quantos dias sem atendimento?<input type="number" min={1} max={365} required value={value} onChange={e => { setValue(Number(e.target.value)); setSaved(false); }} /></label><p className="form-hint">Com {value} dias, o rótulo “Ausência prolongada” aparece no {value + 1}º dia.</p><label>Intervalo longo: avisar quando passar de quantos dias?<input type="number" min={1} max={365} required value={intervalDays} onChange={e => { setIntervalDays(Number(e.target.value)); setSaved(false); }} /></label><p className="form-hint">Com {intervalDays} dias, a lista de intervalo longo inclui retornos a partir de {intervalDays + 1} dias entre o último atendimento concluído e o próximo marcado. Os avisos ficam na aba Clientes e no sino do sistema.</p><Button type="submit" icon={Check} disabled={busy}>{saved ? "Preferências salvas" : "Salvar prazos"}</Button></form>;
}
