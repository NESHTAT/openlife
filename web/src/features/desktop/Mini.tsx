import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,AudioLines,Bookmark,ChevronDown,AppWindow,Mic,Minus,Pause,Play,Settings2,Square} from 'lucide-react'
import AskPage from '../meetings/AskPage'
import {fmtBytes,fmtClock,request,v2,type Conversation,type Privacy} from '../../api'
import {describe,useActivity} from '../../activity'
import {DiscardRecording} from '../meetings/DiscardRecording'
import {LocalDrafts,KeepDraft} from '../meetings/LocalDrafts'
import {recorder} from '../../recorder'
import {navigate} from '../../router'
import {createVoiceWave,type VoiceWave} from '../../motion/voice-wave'
import {ProcessingPrefs,type SpeechConfig} from '../meetings/ProcessingPrefs'
import {desktopMode} from './bridge'
import {SystemAudio} from './SystemAudio'
import {LockButton} from './Lock'
import './mini.css'

function MiniResult({id,token,open}:{id:string;token:string;open:(path:string)=>Promise<void>}){
    const {snapshot,notice,connection}=useActivity(id,token,true)
    const state=snapshot?.record.status
    const status=notice || (state==='ready'?'Расшифровка готова':
        state==='failed'||state==='upload_failed'?'Не удалось расшифровать запись':
        state==='cancelled'?'Обработка остановлена':
        connection==='offline'?'Нет сети · Проверим статус после подключения':
        snapshot?describe(snapshot):'Запись принята · Ожидаем расшифровку')
    return <div className="mini-result">
        <div role="status">{status}</div>
        <div>
            <button onClick={()=>void open(`/app/conversations/${id}`)}>Открыть встречу</button>
            <button onClick={()=>recorder.dismissResult()}>Скрыть</button>
        </div>
    </div>
}

export default function Mini({token,name,expand}:{token:string;name?:string|null;expand:()=>Promise<boolean>}) {
    const [snap,setSnap] = useState(recorder.snapshot)
    const [permitted,setPermitted] = useState(false)
    const [speech,setSpeech]=useState<SpeechConfig>()
    const [checking,setChecking]=useState(false)
    const [checkError,setCheckError]=useState('')
    const [revision,refresh]=useState(0)
    const check=useRef<AbortController|null>(null)
    const [starting,setStarting] = useState(false)
    const [devices,setDevices] = useState<MediaDeviceInfo[]>([])
    const [device,setDevice] = useState('')
    const [recent,setRecent] = useState<Conversation[]>()
    const [failed,setFailed] = useState(false)
    const [chat,setChat] = useState<'unopened'|'open'|'hidden'>('unopened')
    const assistant = useRef<HTMLElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const canvas = useRef<HTMLCanvasElement>(null)
    const wave = useRef<VoiceWave|null>(null)
    const panel=useRef<HTMLElement>(null)
    const audio=useRef<HTMLAudioElement>(null)
    const [deleting,setDeleting]=useState(false)
    const [duration,setDuration]=useState(0)
    const [position,setPosition]=useState(0)
    const [playing,setPlaying]=useState(false)
    const {state} = snap
    const review=state==='review'
    const live = state==='recording' || state==='paused'
    const idle = state==='idle'
    const time = idle ? 0 : Math.floor(snap.seconds)
    const lastMark=snap.marks.at(-1)
    const marked=state==='recording' && lastMark && time-lastMark.at<2
    const clock = [Math.floor(time/3600),Math.floor(time/60)%60,time%60].map(n=>String(n).padStart(2,'0')).join(':')
    const length=duration||time
    const canSend=permitted && !!speech?.scope && !!(speech.local || speech.host)
    const draft=checking?{...snap,draftBusy:true}:snap
    const settings=()=>void open('/app/settings?section=models')

    useEffect(()=>{
        setCheckError('')
        setChecking(false)
        return ()=>{check.current?.abort();check.current=null}
    },[snap.pendingId,review])

    async function transcribe(){
        const key=snap.pendingId
        if(!canSend || !key || check.current || !speech)return
        const controller=new AbortController()
        check.current=controller
        const {signal}=controller
        audio.current?.pause()
        setChecking(true)
        setCheckError('')
        try{
            const [privacy,config]=await Promise.all([
                request<Privacy>('/settings/privacy',token,{signal}),
                v2<SpeechConfig>(token,'/asr/config',{signal})
            ])
            if(signal.aborted)return
            if(!privacy.accepted || !config.enabled || !config.available || config.scope!==speech.scope ||
                config.local!==speech.local || config.host!==speech.host || config.model!==speech.model){
                setPermitted(false)
                refresh(n=>n+1)
                setCheckError('Настройки изменились · Проверьте способ расшифровки')
                return
            }
            void recorder.retryPending(key)
        }catch{
            if(!signal.aborted)setCheckError('Не удалось проверить разрешения · Попробуйте ещё раз')
        }finally{
            if(!signal.aborted){check.current=null;setChecking(false)}
        }
    }

    useEffect(()=>{
        if(chat==='open'){
            audio.current?.pause()
            void desktopMode('fit',520)
            return
        }
        const node=panel.current!
        const observer=new ResizeObserver(()=>{
            void desktopMode('fit',Math.ceil(node.getBoundingClientRect().height))
        })
        observer.observe(node)
        return ()=>observer.disconnect()
    },[chat])
    useEffect(()=>()=>{void desktopMode('fit',520)},[])
    useEffect(()=>{
        const player=audio.current
        if(!player||!snap.preview||!review)return
        const url=URL.createObjectURL(snap.preview)
        setPosition(0)
        setDuration(0)
        setPlaying(false)
        player.src=url
        return ()=>{player.pause();URL.revokeObjectURL(url)}
    },[snap.preview,review])

    useEffect(()=>{
        recorder.restorePending()
        const unsubscribe=recorder.subscribe(setSnap)
        const signal=createVoiceWave(canvas.current!)
        wave.current=signal
        return ()=>{unsubscribe();signal.destroy()}
    },[])
    useEffect(()=>{
        if (state==='review') setChat(current=>current==='open'?'hidden':current)
    },[state])
    useEffect(()=>{
        if (chat==='open') assistant.current?.querySelector('textarea')?.focus()
        if (chat==='hidden') {
            assistant.current?.querySelector<HTMLDialogElement>('dialog[open]')?.close()
            trigger.current?.focus({preventScroll:true})
        }
        const escape=(event:KeyboardEvent)=>{
            if (event.key!=='Escape' || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return
            if (chat==='open') setChat('hidden')
            else void desktopMode('hide')
        }
        window.addEventListener('keydown',escape)
        return ()=>window.removeEventListener('keydown',escape)
    },[chat])
    useEffect(()=>{
        wave.current?.setMode(state==='review'?'completed':state)
        if (idle) void recorder.devices().then(rows=>setDevices(rows.filter(row=>row.kind==='audioinput' && row.deviceId)))
    },[state,idle])
    useEffect(()=>{
        const controller=new AbortController()
        const signal=controller.signal
        function refresh(){
            void v2<Conversation[]>(token,'/conversations?limit=2',{signal}).then(rows=>{
                if (!signal.aborted) {setRecent(rows);setFailed(false)}
            }).catch(()=>{if(!signal.aborted)setFailed(true)})
        }
        refresh()
        window.addEventListener('focus',refresh)
        return ()=>{controller.abort();window.removeEventListener('focus',refresh)}
    },[token,idle])

    async function open(path?:string) {
        if(await expand() && path) navigate(path)
    }
    async function start() {
        if(starting) return
        setStarting(true)
        try { await recorder.start(device||undefined,permitted) }
        finally {setStarting(false)}
    }
    function play(at?:number){
        const player=audio.current
        if(!player)return
        if(at!==undefined)player.currentTime=at
        void player.play().catch(error=>{
            if(error.name!=='AbortError' && audio.current===player)void open('/app/record')
        })
    }
    const buttons = live ? <>
        <button onClick={()=>state==='recording'?recorder.pause():recorder.resume()}>
            {state==='recording'?<><Pause size={15}/>Пауза</>:<><Play size={15}/>Продолжить</>}
        </button>
        <button className="mini-mark" aria-label="Отметить момент" title="Отметить момент"
            disabled={state==='paused'} onClick={()=>recorder.addMark()}>
            <Bookmark size={17} fill={marked?'currentColor':'none'}/>
        </button>
        <button className="solid" onClick={()=>recorder.stop()}><Square size={13} fill="currentColor"/>Завершить</button>
    </> : idle ?
        <button className="solid" disabled={starting||snap.draftBusy} onClick={()=>void start()}><Mic size={17}/>{starting?'Подключение…':'Начать запись'}</button>
        : <button className="solid" disabled={state==='uploading'} onClick={()=>void open('/app/record')}>
            {snap.progress===100?'Ждём подтверждения':`${speech?.local?'Сохраняем на устройстве':'Передаём запись'} · ${snap.progress??0}%`}
        </button>

    return <><main ref={panel} className="ol-mini" hidden={chat==='open'} data-state={state} aria-label="Mini OpenLife">
        <header><svg width="26" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
            {[3,11,18,7,13,3].map((h,i)=><line key={i} x1={2+i*4} x2={2+i*4} y1={12-h/2} y2={12+h/2}/>)}
        </svg><strong>OpenLife</strong>
            <LockButton/>
            <button aria-label="Настройки" onClick={()=>void open('/app/settings')}><Settings2 size={17}/></button>
            <button aria-label="Скрыть Mini" onClick={()=>void desktopMode('hide')}><Minus size={18}/></button>
        </header>
        <div className="mini-signal" hidden={review}>
            {!review && <output aria-label="Длительность записи">{clock}</output>}
            <canvas ref={canvas} aria-hidden="true"/>
            {idle ? <label><Mic size={14}/><select aria-label="Микрофон" value={device} onChange={e=>setDevice(e.target.value)}>
                <option value="">Основной микрофон</option>
                {devices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`Микрофон ${i+1}`}</option>)}
            </select><ChevronDown size={14}/></label>
            : <span aria-live="polite">{marked?`Отметка · ${fmtClock(lastMark.at)}`:state==='paused'?'На паузе':live?snap.systemAudio?'Микрофон + системный звук':'Запись идёт':'Сохранение'}</span>}
        </div>
        {review && <div className="mini-review">
            <div><strong>{snap.interrupted?'Запись прервалась':'Запись готова'}</strong><small>{fmtBytes(snap.pendingSize)}</small></div>
            <audio ref={audio} preload="metadata" onDurationChange={({currentTarget:p})=>{
                if(Number.isFinite(p.duration))setDuration(p.duration)
            }} onTimeUpdate={({currentTarget:p})=>setPosition(p.currentTime)}
                onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)}/>
            <div>
                <button aria-label={playing?'Пауза':'Прослушать запись'} onClick={()=>playing?audio.current?.pause():play()}>
                    {playing?<Pause size={15} fill="currentColor"/>:<Play size={15} fill="currentColor"/>}
                </button>
                <input type="range" min={0} max={length||1} step={0.1} value={position} disabled={!length}
                    aria-label="Позиция воспроизведения" onChange={e=>{audio.current!.currentTime=e.target.valueAsNumber}}/>
                {length>0 && <output>{position>0?`${fmtClock(position)} / `:''}{fmtClock(Math.ceil(length))}</output>}
            </div>
            {snap.marks.length>0 && <ul className="mini-marks" aria-label="Отметки">
                {snap.marks.map((mark,i)=><li key={i}>
                    <button onClick={()=>play(mark.at)} title={mark.label || 'Важный момент'}>
                        <Bookmark size={14}/><time>{fmtClock(mark.at)}</time>
                        <span>{mark.label || 'Важный момент'}</span>
                    </button>
                </li>)}
            </ul>}
        </div>}
        {idle && <SystemAudio enabled={snap.systemAudio} disabled={starting}/>}
        {review && canSend && <button className="mini-method" disabled={checking} onClick={settings}>
            {speech.model||'Распознавание'} · {speech.local?'Аудио остаётся на компьютере':`Аудио на ${speech.host}`}
        </button>}
        <div hidden={!idle && !review}><ProcessingPrefs key={revision} token={token} onReady={setPermitted}
            onConfig={setSpeech} onSettings={settings}/></div>
        <div className="mini-controls">{review?<>
            {canSend?<button className="solid" disabled={deleting||snap.draftBusy||checking} onClick={()=>void transcribe()}>
                {checking?'Проверяем…':snap.uncertain?'Повторить отправку':'Расшифровать'}
            </button>:<button className="solid" disabled={deleting||snap.draftBusy} onClick={()=>void open('/app/record')}>Открыть запись</button>}
            <DiscardRecording snap={draft} audio={audio} deleting={deleting} setDeleting={setDeleting}/>
        </>:buttons}</div>
        {review && <div className="mini-later"><KeepDraft snap={draft}/>
            {canSend && <button disabled={deleting||snap.draftBusy||checking} onClick={()=>void open('/app/record')}>Открыть запись</button>}
        </div>}
        {(checkError||snap.error) && <p role="alert">{checkError||snap.error}</p>}
        {idle && snap.miniResult && <MiniResult key={snap.miniResult} id={snap.miniResult} token={token} open={open}/>}
        <LocalDrafts snap={snap}/>
        {idle && !snap.drafts.length && !snap.miniResult && (failed || !!recent?.length) && <section>
            <h2>Последние разговоры</h2>
            {failed ? <p>Не удалось загрузить разговоры</p> :
                recent?.map(row=><button key={row.id} onClick={()=>void open(`/app/conversations/${row.id}`)}>
                    <AudioLines size={16}/><span>{row.title || 'Разговор'}</span>
                    <small>{row.duration_seconds!=null?fmtClock(row.duration_seconds):'…'}</small>
                </button>)}
        </section>}
        <button hidden={review && !permitted} ref={trigger} className="mini-question" onClick={()=>setChat('open')}>Спросить OpenLife<ArrowRight size={16}/></button>
        <button className="mini-expand" onClick={()=>void open()}><AppWindow size={15}/>Открыть приложение</button>
    </main>
    {chat!=='unopened' && <main ref={assistant} className="mini-assistant" hidden={chat==='hidden'}
        onClickCapture={event=>{
            const href=(event.target as Element).closest('a')?.getAttribute('href')
            if (!href?.startsWith('/app/')) return
            event.preventDefault()
            event.stopPropagation()
            void open(href)
        }}>
        <AskPage token={token} draft="" name={name} voiceEnabled={chat==='open' && idle && !starting} miniBack={
            <button className="mini-back" onClick={()=>setChat('hidden')} aria-label="К диктофону">
                <ArrowLeft size={16}/>{live ? <>{state==='paused'?<Pause size={14}/>:<AudioLines size={16}/>}{clock}</> : 'Диктофон'}
            </button>
        }/>
    </main>}</>
}
