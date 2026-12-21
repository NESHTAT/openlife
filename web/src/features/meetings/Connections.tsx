import {Fragment, useEffect, useState} from 'react'
import {ArrowLeft, ArrowRight, Folder, Users} from 'lucide-react'
import {fmtClock,v2} from '../../api'
import {navigate,usePath} from '../../router'
import {PageSkeleton} from '../../motion/Skeleton'

import {Agenda, MeetingBrief, type Appointment} from './Agenda'
type Card = {id:string; name:string; organization:string; latest:string; count:number}
type Point = {recording_id:string; text:string; start:number}
type Detail = {
    brief?:Appointment['brief']
    records:{id:string; title:string; date:string}[]
    tasks:(Point & {assignee?:string; deadline?:string})[]
    points:(Point & {tags:string[];previous?:Point})[]
    truncated:boolean
}
const date = (value:string) => new Date(value).toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'})
const groups = [
    ['change','Возможные изменения'],['decision','Решения и договорённости'],
    ['promise','Открытые обещания'],['question','Вопросы для уточнения'],['related','Связанные разговоры'],
]

const pointKey = (p:Point) => JSON.stringify([p.recording_id,p.start,p.text])

function changeChains(rows:Detail['points']):Point[][] {
    const previous=new Map<string,Point>()
    const parents=new Set<string>()
    for (const p of rows) if (p.previous) {
        previous.set(pointKey(p),p.previous)
        parents.add(pointKey(p.previous))
    }
    const covered=new Set<string>()
    const chains:Point[][]=[]
    for (const p of rows) {
        // Walk each branch independently from its latest wording.
        if (parents.has(pointKey(p))) continue
        const chain:Point[]=[]
        const seen=new Set<string>()
        let step:Point|undefined=p
        while (step && !seen.has(pointKey(step))) {
            chain.push(step)
            seen.add(pointKey(step))
            step=previous.get(pointKey(step))
        }
        if (step) continue
        chains.push(chain.reverse())
        for (const key of seen) covered.add(key)
    }
    // Cycles and branches leading into them have no reliable chronology.
    for (const p of rows) if (!covered.has(pointKey(p))) {
        chains.push([p])
        covered.add(pointKey(p))
    }
    return chains
}

export default function Connections({token,kind}:{token:string; kind:'people'|'projects'}) {
    const human = kind === 'people'
    const Icon = human ? Users : Folder
    const path = `/app/${kind}`
    const key = new URL(usePath(),location.origin).searchParams.get('key')
    const [query,setQuery] = useState('')
    const [cards,setCards] = useState<Card[]>()
    const [detail,setDetail] = useState<(Detail & {key:string})>()
    const [failed,setFailed] = useState(false)
    const [revision,retry] = useState(0)
    useEffect(() => {
        const c=new AbortController()
        const options={signal:c.signal}
        setFailed(false)
        const url=`/connections/${kind}`
        void Promise.all([v2<Card[]>(token,url,options),key ? v2<Detail>(token,`${url}?key=${encodeURIComponent(key)}`,options) : undefined])
            .then(([list,data])=>{if (!c.signal.aborted) {setCards(list);setDetail(data && key ? {...data,key}:undefined)}})
            .catch(()=>{if (!c.signal.aborted) setFailed(true)})
        return ()=>c.abort()
    },[token,kind,key,revision])
    const current=cards?.find(c=>c.id===key)
    if (failed) return <div className="empty"><p>Не удалось открыть данные</p>
        <button onClick={()=>retry(n=>n+1)}>Повторить</button><a href={path}>К списку</a></div>
    if (!cards || (key && (detail?.key!==key || !current))) return <PageSkeleton path={path}/>
    const filtered=cards.filter(c=>`${c.name} ${c.organization}`.toLowerCase().includes(query.trim().toLowerCase()))
    if (!key || !detail || !current) return <section className="connections">
        <div className="page-intro"><h1>{human?'Люди':'Проекты'}</h1>
            <p>{human?'Участники встреч с одинаковым именем и организацией собраны вместе':'Из карточек встреч и подтверждённых упоминаний проектов'}</p></div>
        {!cards.length ? <div className="empty"><Icon size={34}/>
            <h2>{human?'Кого вы встречали?':'Над чем вы работаете?'}</h2>
            <p>{human?'Укажите участников при загрузке встречи':'Укажите проект при загрузке или подтвердите реплику с названием проекта'}</p>
            <a href="/app/upload">Добавить встречу</a></div> : <>
            <input type="search" aria-label="Поиск по списку" placeholder={human?'Имя или организация':'Название проекта'} value={query} onChange={e=>setQuery(e.target.value)}/>
            {!filtered.length && <p>Совпадений нет</p>}
            {filtered.map(c=><button key={c.id} className="connection-row" onClick={()=>navigate(`${path}?key=${c.id}`)}>
                <span>{human?c.name.slice(0,1).toUpperCase():<Folder size={19}/>}</span>
                <span>{c.name}{c.organization && ` · ${c.organization}`}<small>Разговоров: {c.count} · {date(c.latest)}</small></span><ArrowRight size={17}/>
            </button>)}
        </>}
    </section>
    const records=new Map(detail.records.map(r=>[r.id,r]))
    function source(p:Point, i:number,meta?:string) {
        const record=records.get(p.recording_id)!
        return <a className="connection-source" key={i} href={`/app/conversations/${record.id}?tab=transcript&t=${p.start}`}>
            {p.text}<small>{[meta,date(record.date),record.title,fmtClock(p.start)].filter(Boolean).join(' · ')}</small></a>
    }
    return <article className="connections">
        <button onClick={()=>navigate(path)}><ArrowLeft size={16}/> {human?'Все люди':'Все проекты'}</button>
        <div className="page-intro"><h1>{current.name}</h1><p>{current.organization && `${current.organization} · `}Разговоров: {current.count}</p></div>
        <Agenda token={token} connection={current.id}/>
        <div className="prep"><h2>К следующей встрече</h2>
            <p>Последний разговор · {date(current.latest)}</p>
            <a href={`/app/ask?connection=${key}`}>Спросить по этим разговорам <ArrowRight size={15}/></a>
        </div>
        {human && <MeetingBrief shared={detail.brief}/>}
        {!!detail.tasks.length && <section><h2>Поручения в работе</h2>
            {detail.tasks.map((t,i)=>source(t,i,[t.assignee,t.deadline && `до ${date(t.deadline+'T12:00')}`].filter(Boolean).join(' · ')))}</section>}
        {groups.map(([tag,title])=>{
            const rows=detail.points.filter(p=>p.tags.includes(tag))
            const chains=tag==='change' ? changeChains(rows) : rows.map(p=>tag==='related' && p.previous ? [p.previous,p] : [p])
            return chains.length>0 && <section key={tag}><h2>{title}</h2>{chains.map((chain,i)=>
                chain.length>1 ? <div className="prep" key={i}>
                    {chain.map((p,j)=><Fragment key={j}>
                        <small>{j===0?'Ранее по теме':j===chain.length-1?'Позже':'Затем'}</small>{source(p,j)}
                    </Fragment>)}
                </div> : source(chain[0],i))}</section>
        })}
        {detail.truncated && <small>Показаны до 100 реплик и 50 поручений</small>}
        <section><h2>История встреч</h2>{detail.records.map(r=><a key={r.id} className="connection-source" href={`/app/conversations/${r.id}`}>{r.title}<small>{date(r.date)}</small></a>)}</section>
    </article>
}
