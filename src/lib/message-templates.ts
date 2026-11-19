import type { IntervalContext, MessageContext, MessageKind, ReturnContext } from "./model";
export type TemplateKind = MessageKind | "return" | "longInterval";
export type MessageTemplates = Record<TemplateKind,string>;
export const TEMPLATE_FIELDS=["cliente","data","horario","procedimentos","endereco","valor","sinal","saldo","pagamento","atelie"] as const;
export const RETURN_FIELDS=["cliente","ultimo_procedimento","data_ultimo_atendimento","dias_sem_atendimento","atelie"] as const;
export const INTERVAL_FIELDS=[...RETURN_FIELDS,"data_proximo_atendimento","horario_proximo_atendimento","proximo_procedimento","intervalo_dias"] as const;
export const DEFAULT_TEMPLATES:MessageTemplates={
  confirmation:"Olá, {cliente}!\n\nAgendamento confirmado para o dia {data} às {horario} horas.\n\nProcedimento(s): {procedimentos}\nEndereço: {endereco}\nValor do atendimento: {valor}\n{pagamento}\n\nTe espero! ✨\n{atelie}",
  reminder:"Olá, {cliente}!\n\nPassando para lembrar do seu agendamento no dia {data} às {horario} horas.\n\nProcedimento(s): {procedimentos}\nEndereço: {endereco}\nValor do atendimento: {valor}\n{pagamento}\n\nTe espero! Se precisar de algo, me avise. ✨\n{atelie}",
  return:"Olá, {cliente}! Tudo bem?\n\nSeu último atendimento de {ultimo_procedimento} foi em {data_ultimo_atendimento}, há {dias_sem_atendimento} dias.\n\nVamos combinar seu próximo horário? Me avise para encontrarmos um dia para você. ✨\n{atelie}",
  longInterval:"Olá, {cliente}! Tudo bem?\n\nSeu último atendimento de {ultimo_procedimento} foi em {data_ultimo_atendimento}, e o próximo está marcado para {data_proximo_atendimento} às {horario_proximo_atendimento}. O intervalo entre eles será de {intervalo_dias} dias.\n\nQue tal fazermos mais um atendimento entre essas datas? Me avise e encontramos um horário para você. ✨\n{atelie}",
};
export function validTemplate(text:string,fields:readonly string[]=TEMPLATE_FIELDS){return !!text.trim()&&text.length<=2000&&[...text.matchAll(/\{([^{}]*)\}/g)].every(m=>fields.includes(m[1]))&&!text.replace(/\{[^{}]*\}/g,"").match(/[{}]/);}
const returnValues=(c:ReturnContext,days:number):Record<string,string>=>({cliente:c.client,ultimo_procedimento:c.procedures.join(" + "),data_ultimo_atendimento:c.date.split("-").reverse().join("/"),dias_sem_atendimento:String(days),atelie:c.business});
export function renderReturnMessage(c:ReturnContext,days:number,template:string){const values=returnValues(c,days);return template.replace(/\{([^{}]*)\}/g,(_,key:string)=>values[key]??`{${key}}`);}
export function renderIntervalMessage(c:IntervalContext,days:number,template:string){const values={...returnValues(c,days),data_proximo_atendimento:c.nextDate.split("-").reverse().join("/"),horario_proximo_atendimento:c.nextTimeUnknown?"a definir":c.nextTime,proximo_procedimento:c.nextProcedures.join(" + "),intervalo_dias:String(c.intervalDays)} as Record<string,string>;return template.replace(/\{([^{}]*)\}/g,(_,key:string)=>values[key]??`{${key}}`);}
const amount=(cents:number)=>`R$ ${(cents/100).toFixed(2).replace(".",",")}`;
export function renderMessage(c:MessageContext,template:string){
 const payment:string[]=[];
 if(c.deposit>0)payment.push(`Sinal já recebido: ${amount(c.deposit)}`);
 if(c.paid>c.deposit&&c.paid<c.price)payment.push(`Total já recebido: ${amount(c.paid)}`);
 if(!c.pricePending){if(c.paid>=c.price)payment.push(c.price?"Pagamento integral já recebido.":"Atendimento sem cobrança.");else payment.push(`Valor restante: ${amount(Math.max(0,c.price-c.paid))}`);}
 const values:Record<string,string>={cliente:c.client,data:c.date.split("-").reverse().join("/"),horario:c.timeUnknown?"a definir":c.time,procedimentos:c.procedures.join(" + "),endereco:c.address||"[informe o endereço]",valor:c.pricePending?"a definir":amount(c.price),sinal:amount(c.deposit),saldo:c.pricePending?"a definir":amount(Math.max(0,c.price-c.paid)),pagamento:payment.join("\n"),atelie:c.business};
 return template.replace(/\{([^{}]*)\}/g,(_,key:string)=>values[key]??`{${key}}`);
}
