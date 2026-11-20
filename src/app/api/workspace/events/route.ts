import {AccessError,authenticatedIdentity} from "@/lib/supabase/workspace";
import {workspaceEvents} from "@/lib/workspace-events";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function GET(request:Request) {
  try {
    const {supabase,ownerId,expiresAt}=await authenticatedIdentity();
    const {data,error}=await supabase.rpc("nail_read_revision");
    if(error)return new Response(null,{status:error.code==="42501"?403:503});
    const encoder=new TextEncoder();let stop=()=>{};
    const stream=new ReadableStream<Uint8Array>({
      start(controller) {
        let closed=false,unsubscribe=()=>{};
        const send=(revision:number,branding=false)=>{if(!closed)controller.enqueue(encoder.encode(`data: ${JSON.stringify({revision,...(branding?{branding:true}:{})})}\n\n`));};
        const heartbeat=setInterval(()=>{if(!closed){try{controller.enqueue(encoder.encode(": ping\n\n"));}catch{stop();}}},25000);
        const timeout=setTimeout(()=>stop(),Math.max(1000,Math.min(300000,expiresAt-Date.now()-5000)));
        stop=()=>{if(closed)return;closed=true;clearInterval(heartbeat);clearTimeout(timeout);unsubscribe();request.signal.removeEventListener("abort",stop);try{controller.close();}catch{}};
        try{unsubscribe=workspaceEvents.subscribe(ownerId,send);}catch{stop();return;}
        request.signal.addEventListener("abort",stop,{once:true});
        if(request.signal.aborted)stop();else send(Number(data));
      },cancel(){stop();},
    });
    return new Response(stream,{headers:{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"private, no-store, no-transform","X-Accel-Buffering":"no"}});
  }catch(error){return new Response(null,{status:error instanceof AccessError?error.status:503});}
}
