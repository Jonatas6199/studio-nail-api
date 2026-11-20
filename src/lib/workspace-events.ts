type Listener=(revision:number,branding?:boolean)=>void;

export class WorkspaceEvents {
  private listeners=new Map<string,Set<Listener>>();
  subscribe(owner:string,listener:Listener) {
    const group=this.listeners.get(owner)??new Set<Listener>();
    if(group.size>=20)throw new Error("TOO_MANY_CONNECTIONS");
    group.add(listener);this.listeners.set(owner,group);
    return ()=>{group.delete(listener);if(!group.size)this.listeners.delete(owner);};
  }
  publish(owner:string,revision:number,branding=false) {
    if(!Number.isSafeInteger(revision)||revision<0)return;
    for(const listener of this.listeners.get(owner)??[]){try{listener(revision,branding);}catch{this.listeners.get(owner)?.delete(listener);}}
  }
}
const shared=globalThis as typeof globalThis&{nailWorkspaceEvents?:WorkspaceEvents};
export const workspaceEvents=shared.nailWorkspaceEvents??(shared.nailWorkspaceEvents=new WorkspaceEvents());
