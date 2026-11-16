import type { MessageContext, MessageKind } from "./model";
export type MessageTemplates = Record<MessageKind,string>;
export const TEMPLATE_FIELDS=["cliente","data","horario","procedimentos","endereco","valor","sinal","saldo","pagamento","atelie"] as const;
export const DEFAULT_TEMPLATES:MessageTemplates={
  confirmation:"Olá, {cliente}!\n\nAgendamento confirmado para o dia {data} às {horario} horas.\n\nProcedimento(s): {procedimentos}\nEndereço: {endereco}\nValor do atendimento: {valor}\n{pagamento}\n\nTe espero! ✨\n{atelie}",
  reminder:"Olá, {cliente}!\n\nPassando para lembrar do seu agendamento no dia {data} às {horario} horas.\n\nProcedimento(s): {procedimentos}\nEndereço: {endereco}\nValor do atendimento: {valor}\n{pagamento}\n\nTe espero! Se precisar de algo, me avise. ✨\n{atelie}",
};
export function validTemplate(text:string){return !!text.trim()&&text.length<=2000&&[...text.matchAll(/\{([^{}]*)\}/g)].every(m=>(TEMPLATE_FIELDS as readonly string[]).includes(m[1]))&&!text.replace(/\{[^{}]*\}/g,"").match(/[{}]/);}
const amount=(cents:number)=>`R$ ${(cents/100).toFixed(2).replace(".",",")}`;
export function renderMessage(c:MessageContext,template:string){
 const payment:string[]=[];
 if(c.deposit>0)payment.push(`Sinal já recebido: ${amount(c.deposit)}`);
 if(c.paid>c.deposit&&c.paid<c.price)payment.push(`Total já recebido: ${amount(c.paid)}`);
 if(!c.pricePending){if(c.paid>=c.price)payment.push(c.price?"Pagamento integral já recebido.":"Atendimento sem cobrança.");else payment.push(`Valor restante: ${amount(Math.max(0,c.price-c.paid))}`);}
 const values:Record<string,string>={cliente:c.client,data:c.date.split("-").reverse().join("/"),horario:c.timeUnknown?"a definir":c.time,procedimentos:c.procedures.join(" + "),endereco:c.address||"[informe o endereço]",valor:c.pricePending?"a definir":amount(c.price),sinal:amount(c.deposit),saldo:c.pricePending?"a definir":amount(Math.max(0,c.price-c.paid)),pagamento:payment.join("\n"),atelie:c.business};
 return template.replace(/\{([^{}]*)\}/g,(_,key:string)=>values[key]??`{${key}}`);
}
