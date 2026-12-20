import {AudioLines,ChevronRight} from 'lucide-react'
import {fmtBytes,fmtClock} from '../../api'
import {recorder,type RecSnapshot} from '../../recorder'
import './local-drafts.css'

export function KeepDraft({snap}:{snap:RecSnapshot}){
    return <button className="keep-draft" disabled={snap.draftBusy} onClick={()=>void recorder.deferPending()}>
        {snap.unsaved?'Повторить сохранение':'Оставить на потом'}
    </button>
}

export function LocalDrafts({snap}:{snap:RecSnapshot}){
    if(snap.state!=='idle'||!snap.drafts.length)return null
    return <div className="local-drafts" role="region" aria-label="Черновики на устройстве">
        <h2>Черновики на устройстве · {snap.drafts.length}</h2>
        <div>{snap.drafts.map(({key,size,seconds,interrupted,unavailable})=>{
            const date=new Date(Number(key.split('.')[1]))
            const title=Number.isFinite(date.getTime())?date.toLocaleString('ru-RU',{
                day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'
            }):'Локальная запись'
            return <button key={key} disabled={snap.draftBusy||unavailable} onClick={()=>void recorder.openDraft(key)}>
                <AudioLines size={17}/>
                <span>{title}<small>{unavailable?'Не удалось прочитать черновик':
                    [interrupted?'Прервана':'',seconds?fmtClock(seconds):'',size?fmtBytes(size):''].filter(Boolean).join(' · ')}</small></span>
                {!unavailable && <ChevronRight size={15}/>}
            </button>
        })}</div>
        <p>Черновики не входят в резервную копию</p>
    </div>
}
