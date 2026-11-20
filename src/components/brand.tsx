"use client";
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';
import {usePathname} from 'next/navigation';

const fallback='/brand/logo.png',demoKey='nail-studio-demo-logo';
const BrandContext=createContext({source:fallback,refresh:()=>{},setDemo:(_value:string|null)=>{}});
export function BrandProvider({children}:{children:ReactNode}) {
 const demo=usePathname()==='/demo', [source,setSource]=useState(fallback);
 const refresh=useCallback(()=>{if(!demo)setSource(`/api/brand/logo?v=${Date.now()}`);},[demo]);
 const setDemo=useCallback((value:string|null)=>{if(!demo)return;if(value)localStorage.setItem(demoKey,value);else localStorage.removeItem(demoKey);setSource(value??fallback);},[demo]);
 useEffect(()=>{if(demo){try{setSource(localStorage.getItem(demoKey)??fallback);}catch{setSource(fallback);}return;}refresh();const visible=()=>{if(document.visibilityState==='visible')refresh();};window.addEventListener('focus',visible);window.addEventListener('nail-brand-updated',refresh);document.addEventListener('visibilitychange',visible);return()=>{window.removeEventListener('focus',visible);window.removeEventListener('nail-brand-updated',refresh);document.removeEventListener('visibilitychange',visible);};},[demo,refresh]);
 return <BrandContext.Provider value={{source,refresh,setDemo}}>{children}</BrandContext.Provider>;
}
export const useBrand=()=>useContext(BrandContext);
export function BrandLogo({className=''}:{className?:string}){const {source}=useBrand();return <img className={`brand-logo ${className}`} src={source} width={369} height={369} alt="LD · Letícia Dalla Nail Designer" onError={e=>{if(!e.currentTarget.src.endsWith(fallback))e.currentTarget.src=fallback;}}/>;}
export function Monogram({className=''}:{className?:string}){return <span className={`ld-monogram ${className}`} aria-label="Letícia Dalla">LD</span>;}
