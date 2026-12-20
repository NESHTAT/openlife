import {useId,useLayoutEffect,useRef,useState} from 'react'
import {json,request,v2} from '../../api'

const choices={
    delete_protocol:{
        title:'Удалить протокол?',
        action:'Удалить протокол',
        details:'Удалятся все редакции протокола. Аудиозапись, расшифровка и задачи останутся',
    },
    delete_transcript:{
        title:'Удалить расшифровку и протокол?',
        action:'Удалить тексты',
        details:'Удалятся тексты, история правок, связанные задачи и ответы чата с цитатами из встречи. Аудиозапись и отметки останутся',
    },
    meeting:{
        title:'Удалить встречу?',
        action:'Удалить встречу',
        details:'Удалятся аудиозапись, отметки, расшифровка, протокол, связанные задачи и ответы чата с цитатами из встречи. Другие встречи и ранее скачанные файлы останутся',
    },
}

export type DeletionKind=keyof typeof choices

export function MeetingDeletion({kind,title,id,token,version,cancel,deleted,stale}:{
    kind:DeletionKind;title:string;id:string;token:string;version:number
    cancel:()=>void;deleted:(version:number)=>void;stale:()=>void
}){
    const uid=useId()
    const dialog=useRef<HTMLDialogElement>(null)
    const safe=useRef<HTMLButtonElement>(null)
    const sending=useRef(false)
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const choice=choices[kind]
    useLayoutEffect(()=>{
        const node=dialog.current!
        node.showModal()
        safe.current?.focus()
        return ()=>node.close()
    },[])

    async function submit(){
        const node=dialog.current
        if(!node?.open || sending.current)return
        sending.current=true
        setBusy(true)
        setError('')
        try{
            let next=version
            if(kind==='meeting')await request(`/recordings/${id}`,token,{method:'DELETE'})
            else{
                const result=await v2<{version:number}>(token,`/meetings/${id}/changes`,json('POST',{version,op:kind,data:{}}))
                next=result.version
            }
            if(node.open && node.isConnected)deleted(next)
        }catch(e){
            if(!node.open || !node.isConnected)return
            if(e instanceof Error && e.message==='stale_workspace')return stale()
            sending.current=false
            setBusy(false)
            setError(e instanceof Error && e.message==='not_found'?'Встреча не найдена или уже удалена':
                'Не удалось подтвердить удаление · Проверьте соединение и повторите попытку')
        }
    }

    return <dialog ref={dialog} className="discard-recording meeting-deletion" aria-labelledby={uid}
        aria-describedby={uid+'-details'} onCancel={event=>{event.preventDefault();if(!sending.current)cancel()}}>
        <h2 id={uid}>{choice.title}</h2>
        <div id={uid+'-details'}>
            <strong>{title}</strong>
            <p className="muted">{choice.details}. Отменить удаление нельзя</p>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="rec-controls">
            <button ref={safe} disabled={busy} onClick={cancel}>Отмена</button>
            <button className="solid" disabled={busy} onClick={()=>void submit()}>
                {busy?'Удаляем…':error?'Повторить удаление':choice.action}
            </button>
        </div>
    </dialog>
}
