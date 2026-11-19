import {createCipheriv,createDecipheriv,createHash,randomBytes,timingSafeEqual} from 'node:crypto';

function key(secret:string){return createHash('sha256').update(`nail-google-v1:${secret}`).digest();}
export function encryptGoogle(value:unknown,secret:string){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(secret),iv);const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64url');}
export function decryptGoogle<T>(value:string,secret:string):T {const bytes=Buffer.from(value,'base64url');if(bytes.length<29)throw new Error('INVALID_GOOGLE_STATE');const decipher=createDecipheriv('aes-256-gcm',key(secret),bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8')) as T;}
export function sameGoogleState(a:string,b:string){if(!a||!b)return false;const first=Buffer.from(a),second=Buffer.from(b);return first.length===second.length&&timingSafeEqual(first,second);}
