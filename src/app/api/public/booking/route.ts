import {createClient} from '@supabase/supabase-js';
import {getConfig} from '@/lib/config';
import {whatsappLink} from '@/lib/whatsapp';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'};
type Procedure={id:string;name:string;price:number;duration:number;availability:{date:string;times:string[]}[]};
export async function GET(request:Request){
 const config=getConfig();if(!config)return Response.json({message:'Agenda temporariamente indisponível.'},{status:503,headers});
 try{
  const client=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.rpc('nail_public_booking');
  if(error||!data)return Response.json({message:'Não foi possível atualizar a agenda. Tente novamente.'},{status:503,headers});
  const query=new URL(request.url).searchParams;
  if(query.size){
   const id=query.get('procedure'),date=query.get('date'),time=query.get('time');
   if(!id||!date||!time||query.size!==3||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))return Response.json({message:'Selecione o procedimento, o dia e o horário.'},{status:400,headers});
   const p=data.procedures.find((item:Procedure)=>item.id===id) as Procedure|undefined;
   if(!p?.availability.some(day=>day.date===date&&day.times.includes(time)))return Response.json({message:'Esse horário não está mais disponível para o procedimento escolhido. Escolha outro horário.'},{status:409,headers});
   const price=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(p.price/100);
   const duration=`${Math.floor(p.duration/60)?Math.floor(p.duration/60)+'h':''}${p.duration%60?' '+p.duration%60+'min':''}`.trim();
   const message=`Olá, ${data.business.professional}! Vi sua agenda e gostaria de solicitar um atendimento de ${p.name} em ${date.split('-').reverse().join('/')} às ${time}.\n\nValor informado: ${price}\nDuração: ${duration}\n\nPodemos confirmar esse horário?`;
   const url=whatsappLink(data.business.phone,message);
   return url?Response.json({url},{headers}):Response.json({message:'O WhatsApp do studio está temporariamente indisponível.'},{status:503,headers});
  }
  return Response.json(data,{headers});
 }catch{return Response.json({message:'Não foi possível atualizar a agenda. Tente novamente.'},{status:503,headers});}
}
