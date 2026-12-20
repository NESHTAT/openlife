import {useEffect, useRef, useState} from 'react'
import {motion} from 'motion/react'
import {fmtClock, json, v2} from '../../api'
import {navigate} from '../../router'
import {toast} from '../../toast-store'

type Source = {recording_id:string; start:number; days:number; revision?:string;deadline?:string}
type Reminder = {id:string; text:string} & (
    {kind:'goal'} | ({kind:'promise'|'task'} & Source)
)

function days(n:number) {
    const last=n%10
    const unit=n%100>=11 && n%100<=14?'дней':last===1?'день':last>=2 && last<=4?'дня':'дней'
    return `${n} ${unit}`
}

function label(row:Reminder) {
    if(row.kind==='goal')return 'Пора пересмотреть цель'
    if(row.kind==='promise')return `Обещание · ${days(row.days)} назад`
    if(row.days<0)return `Просрочено на ${days(-row.days)}`
    return row.days===0?'Срок сегодня':'Срок завтра'
}

function zone() {
    return new URLSearchParams({tz:Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'})
}

export function useReminders(token:string,open:boolean) {
    const [rows,setRows]=useState<Reminder[]>([])
    const [busy,setBusy]=useState(false)
    const current=useRef<AbortController|null>(null)
    const saving=useRef(false)
    const initialized=useRef(false)
    useEffect(()=>{
        async function load(){
            if(document.hidden || saving.current)return
            current.current?.abort()
            const c=current.current=new AbortController()
            try{
                const items=await v2<Reminder[]>(token,`/reminders?${zone()}`,{signal:c.signal})
                if(!c.signal.aborted){
                    initialized.current=true
                    setRows(Array.isArray(items)?items:[])
                }
            }catch{if(!c.signal.aborted)setRows([])}
        }
        if(open || !initialized.current)void load()
        const timer=window.setInterval(load,300000)
        document.addEventListener('visibilitychange',load)
        return ()=>{
            current.current?.abort()
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange',load)
        }
    },[token,open])

    async function change(row:Reminder,action:1|7|'done'|'schedule',deadline?:string){
        if(saving.current)return
        const {id,kind}=row
        const pause=typeof action==='number'
        saving.current=true
        current.current?.abort()
        setBusy(true)
        try{
            const body=pause?{id,kind,days:action}:{id,kind,action,deadline,revision:row.kind!=='goal' && row.revision}
            const items=await v2<Reminder[]>(token,`/reminders/${pause?'snooze':'action'}?${zone()}`,json('POST',body))
            setRows(items)
            window.dispatchEvent(new Event('openlife:reminders-changed'))
            toast(action===1?'Напомним завтра':action===7?'Напомним через неделю':action==='done'?'Отмечено как выполненное':'Срок сохранён')
        }catch(e){
            const stale=e instanceof Error && ['reminder_changed','stale_workspace'].includes(e.message)
            toast(stale?'Напоминание уже изменилось':pause?'Не удалось отложить напоминание':'Не удалось сохранить изменение',{kind:'error'})
            if(stale){
                setRows(old=>old.filter(item=>item.kind!==kind || item.id!==id))
                window.dispatchEvent(new Event('openlife:reminders-changed'))
            }
        }finally{saving.current=false;setBusy(false)}
    }
    return {rows,busy,change}
}

export function ReminderList({state,close}:{state:ReturnType<typeof useReminders>;close:()=>void}) {
    const [editing,setEditing]=useState<string>()
    const today=new Date().toLocaleDateString('sv-SE')
    if(!state.rows.length)return null
    return <>
        <header>НАПОМИНАНИЯ</header>
        {state.rows.map(row=><motion.div key={`${row.kind}:${row.id}`} className="bell-reminder"
            layout="position" layoutDependency={state.rows.length} transition={{duration:.2,ease:'easeOut'}}>
            <button role="menuitem" className="pop-item" onClick={()=>{
                close()
                navigate(row.kind==='goal'?`/app/settings/memory?goal=${row.id}`:
                    `/app/conversations/${row.recording_id}?tab=transcript&t=${row.start}`)
            }}>
                <span><small>{label(row)}{row.kind!=='goal' && ` · ${fmtClock(row.start)}`}</small>
                    <span>{row.text}</span></span>
            </button>
            {row.kind!=='goal' && row.revision && (editing===row.revision ?
                <form className="reminder-schedule" onSubmit={event=>{
                    event.preventDefault()
                    const date=String(new FormData(event.currentTarget).get('deadline'))
                    setEditing(undefined)
                    void state.change(row,'schedule',date)
                }}>
                    <label>Срок задачи<input type="date" name="deadline" required min={today}
                        defaultValue={row.deadline && row.deadline>=today?row.deadline:today}/></label>
                    <div role="group" aria-label="Изменить срок">
                        <button type="button" onClick={()=>setEditing(undefined)}>Отмена</button>
                        <button disabled={state.busy}>Сохранить</button>
                    </div>
                </form> :
                <div role="group" aria-label="Действия с задачей">
                    <button role="menuitem" disabled={state.busy} onClick={()=>void state.change(row,'done')}>Выполнено</button>
                    <button role="menuitem" disabled={state.busy} onClick={()=>setEditing(row.revision)}>{row.deadline?'Перенести срок':'Задать срок'}</button>
                </div>)}
            {(row.kind==='goal'||!row.revision||editing!==row.revision) && <div role="group" aria-label="Отложить напоминание">
                <button role="menuitem" disabled={state.busy} onClick={()=>void state.change(row,1)}>До завтра</button>
                <button role="menuitem" disabled={state.busy} onClick={()=>void state.change(row,7)}>На неделю</button>
            </div>}
        </motion.div>)}
    </>
}
