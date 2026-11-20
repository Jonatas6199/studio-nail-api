"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createDemo, STORAGE_KEY, todayISO, type Store } from "./model";
import type { Command, Workspace } from "./commands";

export function useWorkspace(initial: Workspace | undefined, demo: boolean, paused: boolean, onConflict: () => void) {
  const [store, setStore] = useState<Store | null>(initial?.data ?? null);
  const revision = useRef(initial?.revision ?? 0),remoteRevision=useRef(initial?.revision??0),refreshing=useRef(false);
  const [saving, setSaving] = useState(false); const busy = useRef(false);
  const [error, setError] = useState(""); const [storageError, setStorageError] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const pausedRef = useRef(paused); const conflictRef = useRef(onConflict);
  useEffect(() => { pausedRef.current = paused; conflictRef.current = onConflict; }, [paused, onConflict]);
  useEffect(() => {
    if (!demo) return;
    let seed = createDemo(todayISO());
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) { const saved = JSON.parse(raw) as Store; if (saved.version === 1 && [saved.clients, saved.procedures, saved.appointments, saved.payments, saved.expenses].every(Array.isArray) && saved.availability && saved.business?.professional) seed = saved; }
    } catch { setStorageError(true); }
    setStore(seed);
  }, [demo]);
  useEffect(() => { if (demo && store) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch { setStorageError(true); } } }, [demo, store]);

  const refresh = useCallback(async (force = false) => {
    if (demo || busy.current || refreshing.current || pausedRef.current && !force) return;
    refreshing.current=true;
    try {
      const res = await fetch("/api/workspace", { cache: "no-store",headers:remoteRevision.current>revision.current?{}:{"If-None-Match":`"workspace-${revision.current}"`} });
      if(res.status===304)return;
      if (res.status === 401 || res.status === 403) { setStore(null); window.location.assign("/login"); return; }
      if (!res.ok) throw new Error("Não foi possível atualizar a agenda. Seus dados continuam preservados.");
      const next = await res.json() as Workspace;
      remoteRevision.current=Math.max(remoteRevision.current,next.revision);
      if (!busy.current && (!pausedRef.current || force) && next.revision>=revision.current) { revision.current = next.revision; setStore(next.data); setError(""); setUncertain(false); }
    } catch { setError("Não foi possível atualizar a agenda. Confira sua conexão e tente novamente."); } finally{refreshing.current=false;}
  }, [demo]);

  useEffect(()=>{if(!paused&&remoteRevision.current>revision.current)void refresh();},[paused,refresh]);
  useEffect(() => {
    if (demo) return;
    let source:EventSource|null=null,connected=false,lastCheck=0,debounce:ReturnType<typeof setTimeout>|undefined;
    function connect(){
      source?.close();source=null;connected=false;
      if(document.visibilityState!=="visible")return;
      if(typeof EventSource!=="undefined"){
        source=new EventSource("/api/workspace/events");source.onopen=()=>{connected=true;lastCheck=Date.now();void refresh();};source.onerror=()=>{connected=false;};
        source.onmessage=event=>{try{const data=JSON.parse(event.data),next=data.revision;if(data.branding===true)window.dispatchEvent(new Event("nail-brand-updated"));if(Number.isSafeInteger(next)&&next>revision.current){remoteRevision.current=Math.max(remoteRevision.current,next);clearTimeout(debounce);debounce=setTimeout(()=>void refresh(),150);}}catch{}};
      }
      lastCheck=Date.now();if(typeof EventSource==="undefined")void refresh();
    }
    const onFocus=()=>{if(document.visibilityState==="visible"){if(!source)connect();else void refresh();}else{source?.close();source=null;connected=false;}};
    connect();window.addEventListener("focus",onFocus);document.addEventListener("visibilitychange",onFocus);
    const timer=setInterval(()=>{if(document.visibilityState==="visible"&&Date.now()-lastCheck>=(connected?300000:60000)){lastCheck=Date.now();void refresh();}},15000);
    return()=>{source?.close();clearTimeout(debounce);clearInterval(timer);window.removeEventListener("focus",onFocus);document.removeEventListener("visibilitychange",onFocus);};
  }, [demo, refresh]);

  useEffect(()=>{if(demo)return;let running=false;async function sync(){if(running||document.visibilityState!=="visible")return;running=true;try{const response=await fetch("/api/google/sync",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(response.ok){const data=await response.json();if(Number.isSafeInteger(data.revision)&&data.revision>revision.current){remoteRevision.current=Math.max(remoteRevision.current,data.revision);void refresh();}}}catch{}finally{running=false;}}void sync();const timer=setInterval(()=>void sync(),300000);const onVisible=()=>{if(document.visibilityState==="visible")void sync();};document.addEventListener("visibilitychange",onVisible);return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",onVisible);};},[demo,refresh]);

  async function mutate(command: Command): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true; setSaving(true); setError("");
    const key = JSON.stringify(command);
    const attempt = retry.current?.key === key ? retry.current : { key, id: crypto.randomUUID() };
    retry.current = attempt;
    try {
      const res = await fetch("/api/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: attempt.id, revision: revision.current, command }), cache: "no-store" });
      const result = await res.json();
      if (res.status === 401 || res.status === 403) { setStore(null); window.location.assign("/login"); return false; }
      if (!res.ok) {
        retry.current = null;
        if (res.status === 409 || result.code==="PERSONAL_OVERLAP") {
          if(res.status===409&&result.code!=="STALE_REVISION")conflictRef.current();
          const latest = await fetch("/api/workspace", { cache: "no-store" });
          if (latest.ok) { const next = await latest.json() as Workspace; revision.current = next.revision; setStore(next.data); }
        }
        setError(result.message ?? "Não foi possível salvar. Tente novamente.");
        return false;
      }
      const next = result as Workspace;
      revision.current = next.revision; setStore(next.data); retry.current = null; setUncertain(false);
      return true;
    } catch {
      setError("A conexão foi interrompida e não foi possível confirmar o salvamento. Tente salvar novamente; a mesma operação não será duplicada.");
      setUncertain(true);
      return false;
    } finally { busy.current = false; setSaving(false);if(remoteRevision.current>revision.current&&!pausedRef.current)void refresh(); }
  }

  return { store, setStore, mutate, saving, error, storageError, uncertain, refresh };
}
