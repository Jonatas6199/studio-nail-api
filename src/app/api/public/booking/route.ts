import {createClient} from '@supabase/supabase-js';
import {getConfig} from '@/lib/config';
import {whatsappLink} from '@/lib/whatsapp';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'};
type AvailableDay={date:string;times:string[]};
export async function GET(request:Request){
 const config=getConfig();if(!config)return Response.json({message:'Agenda temporariamente indisponível.'},{status:503,headers});
 try{
  const client=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.rpc('nail_public_times');
  if(error||!data)return Response.json({message:'Não foi possível atualizar a agenda. Tente novamente.'},{status:503,headers});
  const query=new URL(request.url).searchParams;
  if(query.size){
   const date=query.get('date'),time=query.get('time');
   if(!date||!time||query.size!==2||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time))return Response.json({message:'Selecione o dia e o horário.'},{status:400,headers});
   if(!data.availability.some((day:AvailableDay)=>day.date===date&&day.times.includes(time)))return Response.json({message:'Esse horário não está mais disponível. Escolha outro horário.'},{status:409,headers});
   const message=`Olá, ${data.business.professional}! Vi sua agenda e gostaria de solicitar um atendimento em ${date.split('-').reverse().join('/')} às ${time}.\n\nPodemos combinar o procedimento e confirmar esse horário?`;
   const url=whatsappLink(data.business.phone,message);
   return url?Response.json({url},{headers}):Response.json({message:'O WhatsApp do studio está temporariamente indisponível.'},{status:503,headers});
  }
  return Response.json(data,{headers});
 }catch{return Response.json({message:'Não foi possível atualizar a agenda. Tente novamente.'},{status:503,headers});}
}
