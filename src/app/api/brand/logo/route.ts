import {publicLogo} from '@/lib/brand-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){const logo=await publicLogo(),headers={'Content-Type':'image/png','Cache-Control':'public, max-age=0, must-revalidate','X-Content-Type-Options':'nosniff',ETag:logo.etag};return new Response(request.headers.get('if-none-match')===logo.etag?null:new Uint8Array(logo.bytes),{status:request.headers.get('if-none-match')===logo.etag?304:200,headers});}
