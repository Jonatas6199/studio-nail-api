"use client";
import { useState } from "react";
import { Check, Copy, MessageCircle, RotateCcw, ChevronRight, Users } from "lucide-react";
import { addDays, formatDate, initials, type Client, type ReturnContext, type Store } from "@/lib/model";
import { clientReturns, frequentClients, returnContext, returnReceipt, type ClientReturn } from "@/lib/retention";
import { DEFAULT_TEMPLATES, renderReturnMessage } from "@/lib/message-templates";
import { whatsappLink, whatsappNumber } from "@/lib/whatsapp";
import { Button, EmptyState } from "./ui";

export function ClientCare({ store, today, time, onClient, onMessage, compact = false }: { store: Store; today: string; time: string; onClient: (c: Client) => void; onMessage: (entry: ClientReturn) => void; compact?: boolean }) {
  const { waiting, inactive } = clientReturns(store, today, time);
  function rows(entries: ClientReturn[], outreach: boolean) {
    return entries.length ? <div className="care-list">{entries.map(entry => <div className="care-row" key={entry.client.id}>
      <button className="care-client" onClick={() => onClient(entry.client)}><span className={`avatar ${entry.client.color}`}>{initials(entry.client.name)}</span><span><strong>{entry.client.name}</strong><small>{entry.days} dias sem atendimento · {formatDate(entry.last.date, { day: "2-digit", month: "2-digit", year: "numeric" })}</small><small>{entry.last.procedures.map(p => p.name).join(" + ")}</small></span><ChevronRight size={15} /></button>
      {outreach && <Button variant="secondary" icon={MessageCircle} onClick={() => onMessage(entry)}>{returnReceipt(store, entry) ? "Ver mensagem de retorno" : "Preparar retorno"}</Button>}
    </div>)}</div> : <p className="care-empty">{outreach ? "Nenhuma cliente sem retorno nesse prazo." : "Nenhuma cliente com retorno pendente nesse prazo."}</p>;
  }
  return <div className={compact ? "care-panels compact-care" : "care-panels"}>
    <section className={compact ? "care-section" : "panel care-section"} aria-label="Clientes sem retorno marcado"><div className="care-heading"><h2>Retornos a combinar</h2><span className="subtle-badge">{waiting.length}</span></div><p>Há 15 dias ou mais desde o último atendimento concluído, sem próximo horário marcado.</p>{rows(waiting, false)}</section>
    <section className={compact ? "care-section" : "panel care-section"} aria-label="Clientes há muito tempo sem vir"><div className="care-heading"><h2>Um convite para voltar</h2><span className="subtle-badge">{inactive.length}</span></div><p>Mais de {store.retention?.inactiveAfterDays ?? 26} dias sem atendimento e sem retorno marcado.</p>{rows(inactive, true)}</section>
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
  const [message, setMessage] = useState(standard); const [copied, setCopied] = useState(false); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const receipt = returnReceipt(store, entry), number = whatsappNumber(context.phone), link = number && message.trim() ? whatsappLink(context.phone, message) : null;
  async function mark(sent: boolean) { setBusy(true); setError(""); try { if (!await onSent(context, sent)) setError("Não foi possível atualizar a marcação de envio."); } finally { setBusy(false); } }
  return <div className="editor-form whatsapp-editor"><div className="message-recipient"><span className={`avatar ${entry.client.color}`}>{initials(entry.client.name)}</span><div><strong>{entry.client.name}</strong><small>{entry.client.phone || "Sem telefone cadastrado"}</small></div></div>
    <p className="info-box">Último atendimento: {formatDate(entry.last.date)} · {entry.days} dias · {context.procedures.join(" + ")}</p>
    {!number && <p className="warning-box">Preencha um telefone válido com DDD na ficha da cliente para abrir o WhatsApp.</p>}
    <label htmlFor="return-message">Mensagem para a cliente</label><textarea id="return-message" rows={11} maxLength={4000} value={message} onChange={e => { setMessage(e.target.value); setCopied(false); }} />
    <div className="message-actions">{link ? <a className="button button-primary" href={link} target="_blank" rel="noopener noreferrer"><MessageCircle size={17} />Abrir WhatsApp</a> : <Button disabled icon={MessageCircle}>Abrir WhatsApp</Button>}<Button variant="secondary" icon={copied ? Check : Copy} onClick={async () => { try { await navigator.clipboard.writeText(message); setCopied(true); setError(""); } catch { setError("Selecione e copie o texto pelo menu do celular."); } }}>{copied ? "Mensagem copiada" : "Copiar mensagem"}</Button></div>
    <p className="form-hint">Você revisa e envia dentro do WhatsApp. No iPhone, copie e cole no Business se o link abrir o pessoal.</p>
    {receipt ? <div className="message-sent"><span><Check size={16} />Você marcou como enviada em {new Date(receipt.sentAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.</span><Button variant="ghost" disabled={busy} onClick={() => void mark(false)}>Desfazer marcação</Button></div> : <Button variant="secondary" icon={Check} disabled={busy} onClick={() => void mark(true)}>Já enviei o convite de retorno</Button>}
    <Button variant="ghost" icon={RotateCcw} onClick={() => { setMessage(standard()); setCopied(false); }}>Restaurar mensagem padrão</Button>{error && <p role="alert" className="form-error">{error}</p>}
  </div>;
}

export function RetentionSettings({ days, onSave }: { days: number; onSave: (days: number) => Promise<boolean> }) {
  const [value, setValue] = useState(days), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  return <form className="panel settings-card editor-form" onSubmit={async e => { e.preventDefault(); setBusy(true); setSaved(false); try { if (await onSave(value)) setSaved(true); } finally { setBusy(false); } }}><h2>Retorno das clientes</h2><p>O alerta de retorno a combinar aparece após 15 dias do atendimento concluído e desaparece quando houver um próximo horário marcado.</p><label>Avisar quando passar de quantos dias sem atendimento?<input type="number" min={1} max={365} required value={value} onChange={e => { setValue(Number(e.target.value)); setSaved(false); }} /></label><p className="form-hint">Com {value} dias, a lista “Um convite para voltar” começa no {value + 1}º dia. Os avisos de retorno ficam na aba Clientes e no sino do sistema.</p><Button type="submit" icon={Check} disabled={busy}>{saved ? "Preferência salva" : "Salvar prazo"}</Button></form>;
}
