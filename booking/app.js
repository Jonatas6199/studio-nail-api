const API='https://studio-nail-api-production.up.railway.app';
const root=document.getElementById('ld-public-preview');
const q=id=>root.querySelector('#ld-'+id);
const parsed=s=>new Date(`${s}T12:00:00-03:00`);
const short=s=>s.split('-').reverse().join('/');
const full=s=>parsed(s).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo',day:'numeric',month:'long',weekday:'long'});
let data=null,selected='',time='',month='',loadedAt=0,loading=false,sending=false,refreshPromise;
function times(date){return data?.availability.find(d=>d.date===date)?.times??[];}
function status(message){q('status').textContent=message;}
function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
function shift(m,n){const [y,k]=m.split('-').map(Number),d=new Date(Date.UTC(y,k-1+n,1));return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;}
function render(){
 q('refresh').disabled=loading||sending;
 q('whatsapp').disabled=!data||!time||loading||sending;
 q('whatsapp').textContent=sending?'Conferindo horário…':'Solicitar pelo WhatsApp ↗';
 q('days').replaceChildren();q('slots').replaceChildren();q('summary').replaceChildren();
 q('prev').disabled=!data||loading||sending||month<=data.today.slice(0,7);
 q('next').disabled=!data||loading||sending||month>=data.maxDate.slice(0,7);
 if(!data){q('month').textContent=loading?'Carregando…':'Agenda indisponível';q('selected-date').textContent='';return;}
 q('month').textContent=parsed(`${month}-01`).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo',month:'long',year:'numeric'});
 q('limit').textContent=`Agenda aberta de ${short(data.today)} a ${short(data.maxDate)} · Horário de Brasília`;
 const [year,m]=month.split('-').map(Number),first=new Date(Date.UTC(year,m-1,1)),offset=(first.getUTCDay()+6)%7,count=new Date(Date.UTC(year,m,0)).getUTCDate();
 for(let i=0;i<offset;i++)q('days').append(node('span',''));
 for(let day=1;day<=count;day++){
  const d=`${month}-${String(day).padStart(2,'0')}`,free=d>=data.today&&d<=data.maxDate&&times(d).length;
  const b=node('button',String(day));b.type='button';b.className='ld-day'+(free?' has-slots':'');b.disabled=!free||loading||sending;
  b.setAttribute('aria-label',`${short(d)} · ${free?free+(free===1?' horário disponível':' horários disponíveis'):'Indisponível'}`);b.setAttribute('aria-pressed',String(d===selected));
  b.onclick=()=>{selected=d;time='';status('');render();};q('days').append(b);
 }
 q('selected-date').textContent=selected?full(selected):'Selecione uma data disponível';
 const available=times(selected);
 for(const t of available){const b=node('button',t);b.type='button';b.disabled=loading||sending;b.setAttribute('aria-pressed',String(t===time));b.onclick=()=>{time=t;status('');render();};q('slots').append(b);}
 if(!available.length)q('slots').append(node('p','Não há horários disponíveis para este dia.'));
 q('summary').append(node('strong',time?`${short(selected)} às ${time}`:'Selecione um horário para continuar'));
}
async function read(path){const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);try{const response=await fetch(API+path,{cache:'no-store',credentials:'omit',signal:controller.signal});const body=await response.json();if(!response.ok)throw Object.assign(new Error(body.message||'Não foi possível consultar a agenda.'),{status:response.status});return body;}finally{clearTimeout(timeout);}}
async function refresh(){
 if(refreshPromise)return refreshPromise;
 refreshPromise=(async()=>{loading=true;render();try{
  const next=await read('/api/public/booking');
  if(!Array.isArray(next.availability)||!next.today||!next.maxDate)throw new Error('Agenda temporariamente indisponível.');
  data=next;loadedAt=Date.now();
  if(!selected||selected<data.today||selected>data.maxDate||!times(selected).length){selected=data.availability[0]?.date??data.today;time='';}
  if(!times(selected).includes(time))time='';
  month=selected.slice(0,7);
  status(data.availability.length?'':'Não há horários livres nos próximos 60 dias.');
 }catch(e){data=null;time='';status('Não foi possível atualizar a agenda. Toque em “Atualizar horários” para tentar novamente.');}finally{loading=false;render();}})();
 try{await refreshPromise;}finally{refreshPromise=null;}
}
q('prev').onclick=()=>{month=shift(month,-1);render();};q('next').onclick=()=>{month=shift(month,1);render();};
q('refresh').onclick=()=>{status('Atualizando horários…');void refresh();};
q('whatsapp').onclick=async()=>{
 if(!data||!time||sending)return;
 sending=true;status('');render();
 try{
  const query=new URLSearchParams({date:selected,time});
  const result=await read('/api/public/booking?'+query);
  if(!/^https:\/\/wa\.me\/\d+\?text=/.test(result.url))throw new Error('Não foi possível abrir o WhatsApp do studio.');
  window.location.assign(result.url);
 }catch(e){const message=e.message==='Failed to fetch'||e.name==='AbortError'?'Não foi possível conferir o horário. Verifique sua conexão e tente novamente.':e.message;await refresh();status(message);}finally{sending=false;render();}
};
const updateIfNeeded=()=>{if(document.visibilityState==='visible'&&!sending&&Date.now()-loadedAt>30000)void refresh();};
window.addEventListener('focus',updateIfNeeded);document.addEventListener('visibilitychange',updateIfNeeded);setInterval(updateIfNeeded,60000);
const logo=root.querySelector('.ld-brand img');logo.addEventListener('error',()=>{if(!logo.src.endsWith('/assets/logo.png'))logo.src='assets/logo.png';});logo.src=API+'/api/brand/logo';
void refresh();
