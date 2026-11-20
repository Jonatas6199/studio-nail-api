import {NextResponse} from 'next/server';
import {getConfig} from '@/lib/config';
import {authenticatedIdentity,AccessError} from '@/lib/supabase/workspace';
import {limitedLogoBody,normalizeLogo} from '@/lib/brand-image';
import {invalidateLogo} from '@/lib/brand-server';
import {workspaceEvents} from '@/lib/workspace-events';
export const runtime='nodejs';
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
 if(request.headers.get('origin')!==getConfig()?.appUrl)return reply({message:'Origem não permitida.'},403);
 try{
  const {supabase,ownerId}=await authenticatedIdentity();
  if(!request.headers.get('content-type')?.startsWith('multipart/form-data'))return reply({message:'Escolha uma imagem PNG, JPG ou WebP.'},415);
  const body=await limitedLogoBody(request),form=await new Response(new Uint8Array(body),{headers:{'Content-Type':request.headers.get('content-type')!}}).formData();
  let data:string|null=null;
  if(form.get('action')!=='restore'){const file=form.get('logo');if(!(file instanceof File)||!['image/png','image/jpeg','image/webp'].includes(file.type))return reply({message:'Escolha uma imagem PNG, JPG ou WebP.'},422);data=(await normalizeLogo(new Uint8Array(await file.arrayBuffer()))).toString('base64');}
  const saved=await supabase.rpc('nail_set_brand_logo',{p_image:data});
  if(saved.error)return reply({message:saved.error.code==='42501'?'Esta conta não pode alterar a identidade do studio.':'Não foi possível salvar o logo. Tente novamente.'},saved.error.code==='42501'?403:503);
  invalidateLogo();workspaceEvents.publish(ownerId,Number(saved.data),true);
  return reply({saved:true});
 }catch(error){return reply({message:error instanceof AccessError?error.message:error instanceof Error&&error.message==='LOGO_TOO_LARGE'?'Use uma imagem de até 4 MB, preferencialmente com até 2000 × 2000 pixels.':'Não foi possível usar essa imagem. Escolha um PNG, JPG ou WebP estático com até 2000 × 2000 pixels.'},error instanceof AccessError?error.status:422);}
}
