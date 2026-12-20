import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {recorder, type RecSnapshot} from '../../recorder'
import {toast} from '../../toast-store'
import {navigate} from '../../router'
import {fmtClock,v2,type Conversation} from '../../api'

type Action = 'mini'|'main'|'hide'|'fit'|RecSnapshot['state']
declare global {
    interface Window {
        __OPENLIFE_DESKTOP__?: boolean
        __TAURI_INTERNALS__?: {
            invoke(command:'desktop_mode', payload:{action:Action;seconds?:number;height?:number}):Promise<void>
            invoke(command:'desktop_mode', payload:{action:'panel';panel:string}):Promise<void>
            invoke(command:'system_audio', payload:{action:string;id:string}):Promise<ArrayBuffer>
            invoke(command:'background', payload:{action:'status'|'enable'|'disable'|'activity'|'notify'}):Promise<boolean>
        }
    }
}

export const desktop = Boolean(window.__OPENLIFE_DESKTOP__ && window.__TAURI_INTERNALS__)

export async function desktopMode(action:Action, value?:number) {
    if (!desktop) return false
    try {
        await window.__TAURI_INTERNALS__!.invoke('desktop_mode',action==='fit'?{action,height:value}:{action,seconds:value})
        return true
    } catch {
        toast('Не удалось переключить окно OpenLife')
        return false
    }
}

export function openMini() {
    window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
}

export function useMini(token:string,blocked=false) {
    const [mini,setMini] = useState(false)
    // A lock response may arrive while Tauri is still resizing the window.
    // Update permissions without discarding the pending mode change.
    const locked=useRef(blocked)
    const recent=useRef<string[]>([])
    useLayoutEffect(()=>{
        if(!desktop || !navigator.platform.startsWith('Mac'))return
        let pending:AbortController|undefined
        const send=(data:object)=>window.__TAURI_INTERNALS__!.invoke('desktop_mode',{
            action:'panel',panel:JSON.stringify(data)
        }).catch(()=>{})
        async function refresh(event:Event){
            pending?.abort()
            recent.current=[]
            if(!token || blocked)return send({message:token?'OpenLife заблокирован':'Войдите в OpenLife'})
            pending=new AbortController()
            const {signal}=pending
            const tz=encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)
            try{
                const [counts,rows]=await Promise.all([
                    v2(token,`/stats/menu?tz=${tz}`,{signal}),
                    (event as CustomEvent).detail?v2<Conversation[]>(token,'/conversations?limit=3',{signal}):[]
                ])
                if(signal.aborted)return
                recent.current=rows.map(row=>row.id)
                void send({counts,rows:rows.map(row=>({
                    title:row.title?.slice(0,160)||'Разговор',
                    subtitle:[new Date(row.recorded_at).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),
                        row.duration_seconds?fmtClock(row.duration_seconds):''].filter(Boolean).join(' · ')
                }))})
            }catch{if(!signal.aborted)void send({message:'Не удалось загрузить сводку'})}
        }
        window.addEventListener('openlife:panel',refresh)
        return ()=>{
            pending?.abort()
            recent.current=[]
            void send({clear:true})
            window.removeEventListener('openlife:panel',refresh)
        }
    },[token,blocked])
    useLayoutEffect(()=>{locked.current=blocked},[blocked])
    useEffect(()=>{
        if (!desktop) return
        let last = ''
        return recorder.subscribe(({state,seconds})=>{
            const tick = `${state}:${seconds}`
            if (tick !== last) void desktopMode(state,seconds)
            last = tick
        })
    },[])
    useLayoutEffect(()=>{
        if (!desktop) return
        let active = true
        async function resize(next:boolean) {
            if (await desktopMode(next?'mini':'main') && active) setMini(next)
        }
        function change(event:Event) {
            const action = (event as CustomEvent).detail
            const selected=/^recent[012]$/.test(action)?recent.current[Number(action.slice(-1))]:undefined
            if (selected || ['settings','record','conversations','favorites','day','tasks','ask'].includes(action)) {
                void desktopMode('main').then(ok => {
                    if (!ok || !active) return
                    setMini(false)
                    if (token && !locked.current && !document.querySelector('dialog[open]'))
                        navigate(selected?`/app/conversations/${encodeURIComponent(selected)}`:`/app/${action}`)
                })
                return
            }
            if (locked.current && (action==='toggle'||action==='mark')) return
            const {state} = recorder.snapshot
            if (action === 'toggle') {
                if (state === 'recording') recorder.pause()
                else if (state === 'paused') recorder.resume()
                return
            }
            if (action === 'mark') {
                if (state === 'recording') recorder.addMark()
                return
            }
            if (action === 'stop') {
                if (state !== 'recording' && state !== 'paused') return
                recorder.stop()
            }
            if (action === 'finish') toast('Сначала завершите запись и сохраните её или удалите черновик')
            const canShrink = token && !document.querySelector('dialog[open]')
            void resize(Boolean(canShrink && action !== 'main'))
        }
        if (!token && mini) void resize(false)
        window.addEventListener('openlife:desktop',change)
        return ()=>{active=false;window.removeEventListener('openlife:desktop',change)}
    },[token,mini])
    return {mini,expand:async()=>{
        if (!await desktopMode('main')) return false
        setMini(false)
        return true
    }}
}
