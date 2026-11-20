"use client";
import {useEffect,useRef,useState} from 'react';
import {ImagePlus,Check,RotateCcw} from 'lucide-react';
import {BrandLogo,useBrand} from './brand';
import {Button} from './ui';

export function BrandSettings({demo=false,onChanged}:{demo?:boolean;onChanged:()=>void}){
 const brand=useBrand(),input=useRef<HTMLInputElement>(null),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{if(!file){setPreview('');return;}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);},[file]);
 async function save(restore=false){setBusy(true);setError('');setMessage('');try{
  if(demo){if(restore)brand.setDemo(null);else if(file){const value=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file);});brand.setDemo(value);}}
  else{const body=new FormData();if(restore)body.set('action','restore');else if(file)body.set('logo',file);const response=await fetch('/api/brand',{method:'POST',body}),data=await response.json();if(!response.ok)throw new Error(data.message??'Não foi possível salvar o logo.');brand.refresh();}
  setFile(null);if(input.current)input.current.value='';onChanged();setMessage(restore?'Logo original restaurado.':'Logo atualizado.');
 }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar o logo.');}finally{setBusy(false);}}
 return <section className="panel settings-card brand-settings"><div className="settings-card-heading"><ImagePlus size={22}/><h2>Identidade do studio</h2></div><p>Seu logo na tela de entrada e no menu. Nos ícones pequenos, usamos o monograma LD para facilitar a leitura.</p><div className="brand-preview">{preview?<img src={preview} alt="Prévia do novo logo"/>:<BrandLogo/>}</div><label>Escolher logo<input ref={input} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const next=e.target.files?.[0]??null;setError('');setMessage('');if(next&&(!['image/png','image/jpeg','image/webp'].includes(next.type)||next.size>4*1024*1024)){setError('Escolha um PNG, JPG ou WebP de até 4 MB.');e.target.value='';setFile(null);return;}setFile(next);}}/></label><p className="form-hint">PNG, JPG ou WebP, até 4 MB. Uma imagem quadrada funciona melhor. {demo&&'Nesta prévia, a mudança fica apenas neste navegador.'}</p><div className="message-actions"><Button icon={Check} disabled={busy||!file} onClick={()=>void save()}>Salvar logo</Button><Button variant="ghost" icon={RotateCcw} disabled={busy} onClick={()=>void save(true)}>Usar logo original</Button></div>{error&&<p className="form-error" role="alert">{error}</p>}{message&&<p className="form-success" role="status">{message}</p>}</section>;
}
