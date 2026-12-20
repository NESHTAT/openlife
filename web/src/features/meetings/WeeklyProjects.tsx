import {useState} from 'react'
import {AudioLines, ChevronDown} from 'lucide-react'
import {fmtClock, type Conversation} from '../../api'

const sections = [
    ['next','На следующую неделю'],
    ['change','Возможные изменения'],
    ['decision','Решения'],
    ['task','В работе'],
    ['question','Открытые вопросы'],
    ['done','Выполнено'],
] as const

type Item = {
    kind:typeof sections[number][0]; label:string; recording_id:string; start:number
    assignee?:string|null; deadline?:string|null
}
export type WeeklyProject = {name:string; count:number; items:Item[]; partial:boolean}

function Project({project,records,open}:{project:WeeklyProject;records:Map<string,Conversation>;open:boolean}){
    const [expanded,setExpanded] = useState(false)
    const groups = sections.map(([kind,title])=>{
        const items=project.items.filter(item=>item.kind===kind)
        if(kind==='next'||kind==='task')items.sort((a,b)=>(a.deadline||'9999').localeCompare(b.deadline||'9999'))
        return {kind,title,items}
    })
    const hidden=groups.reduce((sum,g)=>sum+Math.max(0,g.items.length-2),0)
    return <details open={open}>
        <summary><strong>{project.name}</strong><span>Встреч: {project.count}</span><ChevronDown size={16}/></summary>
        {project.partial && <small>Показана часть источников</small>}
        {groups.map(({kind,title,items})=>items.length>0 && <div className="weekly-group" key={kind}>
            <h3>{title}</h3>
            <div>{(expanded?items:items.slice(0,2)).map((item,i)=>{
                const record=records.get(item.recording_id)
                const due=item.deadline && new Date(`${item.deadline}T12:00`).toLocaleDateString('ru-RU',{day:'numeric',month:'long'})
                return <a key={i} href={`/app/conversations/${item.recording_id}?tab=transcript&t=${item.start}`}>
                    <span>{item.label}</span>
                    <small><AudioLines size={14}/>{[item.assignee,due && `срок ${due}`,record?.title,fmtClock(item.start)].filter(Boolean).join(' · ')}</small>
                </a>
            })}</div>
        </div>)}
        {hidden>0 && <button aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
            {expanded?'Свернуть':`Показать ещё · ${hidden}`}
        </button>}
    </details>
}

export function WeeklyProjects({projects,conversations}:{projects:WeeklyProject[];conversations:Conversation[]}){
    const records=new Map(conversations.map(c=>[c.id,c]))
    return <section className="weekly-projects" aria-labelledby="weekly-title">
        <h2 id="weekly-title">По проектам</h2>
        <p className="muted">Поручения со встреч этой недели показаны с текущим статусом</p>
        {projects.map((project,i)=><Project key={project.name} project={project} records={records} open={i===0}/>)}
    </section>
}
