import 'server-only';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {getConfig} from './config';

type CachedLogo={bytes:Uint8Array;etag:string;expires:number};
const shared=globalThis as typeof globalThis&{nailLogoCache?:CachedLogo};
export function invalidateLogo(){if(shared.nailLogoCache)shared.nailLogoCache.expires=0;}
export async function publicLogo(){
 if(shared.nailLogoCache&&shared.nailLogoCache.expires>Date.now())return shared.nailLogoCache;
 let bytes:Uint8Array|undefined;
 const config=getConfig();
 if(config){const supabase=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false}});try{const {data,error}=await supabase.rpc('nail_public_logo');if(error)throw error;if(data)bytes=Buffer.from(data,'base64');else bytes=await readFile(`${process.cwd()}/public/brand/logo.png`);}catch{bytes=shared.nailLogoCache?.bytes;}}
 bytes??=await readFile(`${process.cwd()}/public/brand/logo.png`);
 return shared.nailLogoCache={bytes,etag:`"logo-${createHash('sha256').update(bytes).digest('hex').slice(0,24)}"`,expires:Date.now()+30000};
}
