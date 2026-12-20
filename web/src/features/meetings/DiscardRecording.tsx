import {useId,useLayoutEffect,useRef,type RefObject} from 'react'
import {Icon} from '../../icons'
import {recorder,type RecSnapshot} from '../../recorder'

export function DiscardRecording({snap,audio,deleting,setDeleting,active=false}:{
    snap:RecSnapshot;audio:RefObject<HTMLAudioElement|null>;deleting:boolean;setDeleting:(value:boolean)=>void;active?:boolean
}){
    const dialog=useRef<HTMLDialogElement>(null)
    const id=useId()
    useLayoutEffect(()=>{dialog.current?.close()},[active?null:snap.pendingId])
    async function confirm(){
        dialog.current?.close()
        if(active)return recorder.cancel()
        if(deleting)return
        setDeleting(true)
        try {await recorder.discardPending(snap.pendingId)}
        finally {setDeleting(false)}
    }
    return <>
        <button className={active?'ghost':undefined} disabled={deleting||snap.draftBusy} onClick={()=>{audio.current?.pause();dialog.current?.showModal()}}>
            {active?<><Icon name="close" size={16}/> Отменить запись</>:deleting?'Удаляем…':'Удалить'}
        </button>
        <dialog ref={dialog} className="discard-recording" aria-labelledby={id} aria-describedby={id+'-info'}>
            <h2 id={id}>{active?'Остановить и удалить запись?':'Удалить запись?'}</h2>
            <p id={id+'-info'} className="muted">Аудио и все отметки будут удалены с этого устройства. Восстановить их не получится</p>
            <div className="rec-controls">
                <button onClick={()=>dialog.current?.close()}>Оставить</button>
                <button className="solid" onClick={confirm}>Удалить запись</button>
            </div>
        </dialog>
    </>
}
