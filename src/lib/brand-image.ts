import sharp from 'sharp';

export const LOGO_UPLOAD_LIMIT=4*1024*1024;
export async function limitedLogoBody(request:Request){
 if(Number(request.headers.get('content-length'))>LOGO_UPLOAD_LIMIT+16384)throw new Error('LOGO_TOO_LARGE');
 const reader=request.body?.getReader();if(!reader)throw new Error('INVALID_LOGO');
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>LOGO_UPLOAD_LIMIT+16384){await reader.cancel();throw new Error('LOGO_TOO_LARGE');}chunks.push(value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
export async function normalizeLogo(bytes:Uint8Array){
 if(bytes.length>LOGO_UPLOAD_LIMIT)throw new Error('LOGO_TOO_LARGE');
 const image=sharp(bytes,{limitInputPixels:8000000,failOn:'warning'}),meta=await image.metadata();
 if(!['png','jpeg','webp'].includes(meta.format??'')||(meta.pages??1)>1)throw new Error('INVALID_LOGO');
 const result=await image.rotate().resize({width:512,height:512,fit:'inside',withoutEnlargement:true}).png().toBuffer();
 if(result.length>512000)throw new Error('LOGO_TOO_LARGE');return result;
}
