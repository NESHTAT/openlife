import {expect, test, type Page, type Route} from '@playwright/test'
import {readFile} from 'node:fs/promises'

const origin = process.env.OPENLIFE_E2E_URL ?? 'http://127.0.0.1:8080'
const id = 'c7045974-8ea4-4e8f-a01a-90ac1fe05cc5'
const date = '2026-03-10T10:00:00Z'
const record = {id, title: 'План команды', recorded_at: date, created_at: date, status: 'ready',
  duration_seconds: 8, size_bytes: 128044, speakers: 1, tasks: 0, bookmarked: false}
const quote = 'Решили отправить план в пятницу.'
const spec = {id:'0', name:'Стандартная встреча', sections:['Краткое содержание','Решения'], required:[], builtin:true, analysis:true}

function silentWav() {
  const file = Buffer.alloc(record.size_bytes)
  file.write('RIFF'); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22)
  file.writeUInt32LE(8000, 24); file.writeUInt32LE(16000, 28); file.writeUInt16LE(2, 32)
  file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(file.length - 44, 40)
  return file
}

async function fixture(page: Page, meetingTitle:string|null=record.title) {
  const calls: string[] = []
  const api: Record<string, unknown> = {
    '/v2/desktop/lock': {locked:false,minutes:0,biometric:false,available:false},
    '/v2/desktop/lock/activity': {locked:false,minutes:0,biometric:false,available:false},
    '/v1/settings/profile': {name: 'Алексей', email: 'demo@example.test', onboarding: 4},
    '/v1/settings/privacy': {accepted: true, retention_days: 30},
    '/v1/recordings/limits': {max_upload_bytes: 134217728, max_audio_seconds: 7200},
    '/v1/auth/sessions': [{current:true, user_agent:'Тестовый браузер'}, {current:false, user_agent:'Второй вход'}],
    '/v1/auth/logout-all': {status:'logged_out'},
    '/v2/devices': [], '/v2/notifications': {items:[], unread:0},
    '/v2/stats/conversations': {count:125, audio_seconds: 98520},
    '/v2/briefing': {
      hour:9,day:'2026-03-09',today:'2026-03-10',tomorrow:'2026-03-11',conversations:4,decisions:2,
      appointments:[{id:'event1',title:'Презентация выставки',starts:'2026-03-10T10:30:00',brief:[
        {kind:'change',recording_id:id,title:'Планёрка',date:'2026-03-09T12:00:00Z',start:48,text:'Открытие выставки перенесли на 20 марта.',
          previous:{recording_id:'design',title:'Обсуждение макетов',date:'2026-03-06T12:00:00Z',start:64,text:'Договорились открыть выставку 15 марта.'}},
        {kind:'question',recording_id:id,title:'Планёрка',date:'2026-03-09T12:00:00Z',start:96,text:'Кто проведёт первую экскурсию?'},
        {kind:'task',recording_id:id,title:'Планёрка',date:'2026-03-09T12:00:00Z',start:115,text:'Подтвердить время монтажа',assignee:'Анна',deadline:'2026-03-12'},
      ]}],
      morning:{
        event:{id:'event1',title:'Презентация выставки',starts:'2026-03-10T10:30:00'},
        tasks:[{id:'a',recording_id:id,title:'Планёрка',description:'Согласовать макеты афиши',deadline:'2026-03-10',start:42,priority:'high'}],
        promises:[{segment_id:'p',recording_id:id,title:'Планёрка',text:'Пришлю список гостей',observed_at:'2026-03-06T09:00:00',start:93,status:'suggested'}],
      },
      reminders:[
        {id:'b',recording_id:id,title:'Открытие выставки',description:'Передать материалы в печать',assignee:'Анна',deadline:'2026-03-11',start:81,priority:'normal'},
      ],
    },
    '/v2/conversations': [
      {...record, id:'exhibition', recorded_at:'2026-03-13T11:30:00Z', title:'Открытие выставки', speakers:2, tasks:3, duration_seconds:1265, bookmarked:true},
      {...record, id:'design', recorded_at:'2026-03-12T08:15:00Z', title:'Обсуждение макетов', speakers:3, tasks:2, duration_seconds:2330},
      {...record, id:'podcast', recorded_at:'2026-03-11T13:00:00Z', title:'Интервью для подкаста', speakers:2, duration_seconds:3125},
      record,
    ],
    '/v2/asr/config': {available:true, enabled:true},
    '/v2/chat/config': {external_consent_scope:null}, '/v2/meetings/templates': [spec],
    [`/v2/media/${id}/peaks`]: Array.from({length: 288}, (_, i) =>
      Math.abs(Math.sin(i * .076) * Math.sin(i * .48) * Math.cos(i * 1.77))),
    '/v2/meetings/tasks': [
      {id:'poster', meeting:'exhibition', title:'Открытие выставки', text:'Отправить афишу в печать',
        assignee:'Михаил', start:84, status:'in_progress', priority:'high'},
      {id:'layout', meeting:'design', title:'Обсуждение макетов', text:'Согласовать обложку каталога',
        assignee:'Анна', start:137, status:'accepted'},
      {id:'plan', meeting:id, title:record.title, text:'Отправить план команды',
        assignee:'Анна', start:2, status:'suggested'},
    ],
    [`/v2/activity/${id}`]: {record, run_id:'fixture', generation:1, sequence:1, events:[]},
    [`/v2/conversations/${id}`]: {...record, speakers:[], tasks:[], insights:[]},
    [`/v2/meetings/${id}`]: {...record, title:meetingTitle, date, duration:8, version:1,
      info:{description:'', analysis:true, tracks:[], template_spec:spec},
      participants:[], mapping:{}, tasks:[], analysis:[], comments:[], turns:[],
      rows:[{id:'row', text:quote, speaker:'Анна', start:2, end:6, sources:['row'], anchor:'row'}],
      protocol:{status:'draft', fields:{'Краткое содержание':quote, 'Решения':quote},
        refs:{'Краткое содержание':[{text:quote,source:'row',start:2}],'Решения':[{text:quote, source:'row', start:2}]}}},
    [`/v2/meetings/${id}/playback`]: {url:`/api/v2/meetings/${id}/audio`, ttl:900},
  }
  await page.addInitScript(() => localStorage.setItem('openlife.session', JSON.stringify({token:'fixture'})))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname.slice(4)
    calls.push(path)
    if (path.endsWith('/events')) return route.fulfill({contentType:'text/event-stream', body:''})
    if (path.endsWith('/audio')) {
      const file = silentWav()
      const start = Number(route.request().headers().range?.match(/^bytes=(\d+)-/)?.[1] ?? 0)
      return route.fulfill({status:206, contentType:'audio/wav', body:file.subarray(start),
        headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${file.length - 1}/${file.length}`}})
    }
    return route.fulfill({json:api[path] ?? []})
  })
  return calls
}

test('удаление в карточке: отмена, ошибка, повтор и три разных результата без системного confirm',async({page})=>{
  await fixture(page)
  await page.addInitScript(()=>{window.confirm=()=>false})
  const operations:string[]=[]
  let version=1
  await page.route(`**/api/v2/meetings/${id}`,route=>route.fulfill({json:{
    ...record,date,version,archived:true,info:{template_spec:spec,tracks:[],transcript_deleted:version===3},
    participants:[],mapping:{},tasks:[],analysis:[],comments:[],turns:[],rows:[],
    protocol:version===1?{status:'draft',fields:{'Краткое содержание':quote}}:{status:'deleted'},
  }}))
  await page.route(`**/api/v2/meetings/${id}/changes`,async route=>{
    const body=route.request().postDataJSON()
    operations.push(body.op)
    if(operations.length===1)return route.fulfill({status:503,json:{detail:'unavailable'}})
    expect(body.version).toBe(version)
    await route.fulfill({json:{version:++version}})
  })
  await page.route(`**/api/v1/recordings/${id}`,route=>{
    operations.push(route.request().method())
    return route.fulfill({status:204})
  })
  await page.route('**/api/v2/conversations?*',route=>route.fulfill({json:[]}))
  await page.goto(`${origin}/app/conversations/${id}`)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const dialog=page.getByRole('dialog')
  for(const [index,[name,submit,consequence]] of [
    ['Удалить протокол','Удалить протокол','Аудиозапись, расшифровка и задачи останутся'],
    ['Удалить расшифровку и протокол','Удалить тексты','Аудиозапись и отметки останутся'],
    ['Удалить встречу','Удалить встречу','Другие встречи и ранее скачанные файлы останутся'],
  ].entries()){
    await page.setViewportSize(index===1?{width:390,height:844}:{width:1280,height:840})
    await button('Форматы и действия').click()
    const trigger=page.locator('#meeting-options').getByRole('button',{name,exact:true})
    await trigger.click()
    await expect(dialog).toContainText(consequence)
    await expect(dialog).toContainText(record.title)
    await expect(dialog.getByText('Отмена')).toBeFocused()
    if(process.env.OPENLIFE_DELETE_SCREENSHOT)await page.screenshot({path:`${process.env.OPENLIFE_DELETE_SCREENSHOT}-${index}.png`,animations:'disabled'})
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(operations).toHaveLength(index?index+1:0)
    await trigger.click()
    await dialog.getByRole('button',{name:submit,exact:true}).evaluate(node=>{
      const b=node as HTMLButtonElement
      b.click();b.click()
    })
    if(index===0){
      await expect(dialog.getByRole('alert')).toContainText('Не удалось подтвердить')
      expect(operations).toEqual(['delete_protocol'])
      await button('Повторить удаление').click()
      await expect(page.getByText(/Протокол удалён — аудио/)).toBeVisible()
    }else if(index===1){
      await expect(page.getByText('Осталась только аудиозапись')).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
    await expect(dialog).toHaveCount(0)
  }
  await expect(page).toHaveURL(origin+'/app/conversations')
  await expect(page.getByText('Разговоров пока нет')).toBeVisible()
  expect(operations).toEqual(['delete_protocol','delete_protocol','delete_transcript','DELETE'])
})

test('старое подтверждение не действует после смены встречи или блокировки',async({page})=>{
  const calls=await fixture(page)
  await page.addInitScript(()=>Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}},confirm:()=>false}))
  await page.route('**/api/v2/desktop/lock',route=>route.fulfill({json:{locked:route.request().method()==='POST'}}))
  await page.goto(`${origin}/app/conversations/${id}`)
  for(const action of ['navigate','lock']){
    await page.getByRole('button',{name:'Форматы и действия'}).click()
    await page.getByRole('button',{name:'Удалить протокол',exact:true}).click()
    const old=await page.locator('.meeting-deletion .solid').elementHandle()
    if(action==='navigate'){
      await page.evaluate(()=>{history.pushState(null,'','/app/conversations/other');window.dispatchEvent(new PopStateEvent('popstate'))})
    }else await page.evaluate(()=>{window.dispatchEvent(new Event('openlife:lock'))})
    await expect(page.locator('.meeting-deletion')).toHaveCount(0)
    await old!.evaluate(node=>(node as HTMLButtonElement).click())
    if(action==='navigate')await page.goBack()
    else await expect(page.locator('.desktop-lock')).toBeVisible()
  }
  expect(calls.filter(path=>path.endsWith('/changes'))).toEqual([])
})

test('запись без названия получает заголовок и имя файла при скачивании протокола',async({page})=>{
  await fixture(page,null)
  await page.route(`**/api/v2/activity/${id}`,route=>route.fulfill({json:{
    record:{...record,title:null},run_id:'fixture',generation:1,sequence:1,events:[]
  }}))
  await page.route(`**/api/v2/meetings/${id}/export/docx*`,route=>route.fulfill({body:'fixture'}))
  await page.goto(`${origin}/app/conversations/${id}`)
  await expect(page.locator('.protocol-title')).toContainText('Разговор от')
  const download=page.waitForEvent('download')
  await page.getByRole('button',{name:'Скачать',exact:true}).click()
  expect((await download).suggestedFilename()).toMatch(/^Разговор от .+ — Протокол\.docx$/)
})

test('хронология переключает месяц, сохраняет фильтр и открывает таймкод',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:320,height:780})
  const event={id:'a',track:'task',at:'2026-03-10T10:00:00Z',label:'Проверить бюджет',recording_id:id,segment_id:'s',start:42,status:'accepted'}
  await page.route('**/api/v2/life/timeline?*',route=>{
    const search=new URL(route.request().url()).searchParams
    const items=Date.parse(search.get('since')!)>Date.parse(event.at)?[]:search.get('track')==='task'?[event]:
      [event,{...event,id:'b',track:'memory'}]
    return route.fulfill({json:{items,next:null}})
  })
  await page.goto(`${origin}/app/timeline?period=month&date=2026-03-31`)
  await expect(page.locator('.life-entry')).toHaveCount(1)
  await page.getByLabel('Тип события').selectOption('task')
  await page.getByRole('button',{name:'Следующий период'}).click()
  await expect(page.getByText(/За этот период событий нет/)).toBeVisible()
  await expect(page.getByLabel('Дата хронологии')).toHaveValue('2026-04-01')
  await page.getByRole('button',{name:'Предыдущий период'}).click()
  await expect(page.getByLabel('Тип события')).toHaveValue('task')
  await page.locator('.life-entry').click()
  await expect(page).toHaveURL(/tab=transcript&t=42/)
})

test('напоминания откладываются отдельно от уведомлений и ведут к цели', async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  const task={id:'task1',kind:'task',days:0,text:'Проверить бюджет',recording_id:id,start:42}
  const goal={id:'goal1',kind:'goal',text:'Открыть выставку'}
  let items=[task,goal]
  await page.route('**/api/v2/reminders?*',route=>route.fulfill({json:items}))
  await page.route('**/api/v2/reminders/snooze?*',route=>{
    expect(route.request().postDataJSON()).toEqual({id:'task1',kind:'task',days:1})
    items=[goal]
    return route.fulfill({json:items})
  })
  await page.route('**/api/v2/personal',route=>route.fulfill({json:{enabled:true,items:[{...goal,archived:false,topic:''}]}}))
  await page.goto(`${origin}/app`)
  await page.getByRole('button',{name:/Уведомления, напоминаний: 2/}).click()
  await expect(page.getByText('Срок сегодня · 0:42')).toBeVisible()
  await page.locator('.bell-reminder').first().getByText('До завтра').click()
  await expect(page.locator('.bell-reminder')).toHaveCount(1)
  await page.getByRole('menuitem',{name:/Пересмотреть цель/i}).click()
  await expect(page.locator('.personal-focus')).toContainText(goal.text)
})

test('из напоминания можно назначить срок обещанию и завершить задачу',async({page},info)=>{
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  const today=new Date().toLocaleDateString('sv-SE')
  const promise={kind:'promise',id:'s',revision:'a'.repeat(64),text:'Я отправлю список гостей',days:4,recording_id:id,start:93}
  const task={...promise,kind:'task',id:'t',deadline:today,days:0,revision:'b'.repeat(64)}
  let step=0
  await page.route('**/api/v2/reminders?*',route=>route.fulfill({json:[promise]}))
  await page.route('**/api/v2/reminders/action?*',route=>{
    const request=route.request().postDataJSON()
    expect(request).toEqual(step===0
      ?{action:'schedule',id:'s',kind:'promise',revision:promise.revision,deadline:today}
      :{action:'done',id:'t',kind:'task',revision:task.revision})
    return route.fulfill({json:step++===0?[task]:[]})
  })
  await page.route('**/api/v2/meetings/tasks?*',route=>route.fulfill({json:step===1?
    [{...task,meeting:id,status:'accepted',version:2}]:[]}))
  await page.goto(`${origin}/app/tasks`)
  await expect(page.getByText('Здесь пока нет задач')).toBeVisible()
  await page.getByRole('button',{name:/Уведомления, напоминаний: 1/}).click()
  const panel=page.locator('.bell-panel')
  await expect(panel.getByText('Задать срок')).toBeVisible()
  if(process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS==='1')await panel.screenshot({path:info.outputPath('reminder.png'),animations:'disabled'})
  await panel.getByText('Задать срок').click()
  await expect(panel.getByLabel('Срок задачи')).toHaveValue(today)
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await panel.getByText('Сохранить').click()
  await expect(panel.getByText('Перенести срок')).toBeVisible()
  await expect(page.locator('.board-item h2')).toHaveText(task.text)
  await panel.getByText('Выполнено').click()
  await expect(panel.getByText('Пока пусто')).toBeVisible()
  await expect(page.getByText('Здесь пока нет задач')).toBeVisible()
  expect(step).toBe(2)
})

test('фоновый режим Desktop предлагает Mini один раз и не включает запись',async({page})=>{
  await fixture(page)
  await page.route('**/api/v1/settings/profile',r=>r.fulfill({json:{id:'fixture-owner',onboarding:4}}))
  await page.addInitScript(()=>{
    let launch=false
    Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{
      invoke:async(command:string,{action}:{action:string})=>{
        const data=document.documentElement.dataset
        if(command==='desktop_mode'){data.mode=action;return}
        if(command!=='background')throw Error()
        if(action==='enable'||action==='disable')launch=action==='enable'
        if(action==='activity'){data.probes=String(Number(data.probes||0)+1);return true}
        if(action==='notify')data.notifications=String(Number(data.notifications||0)+1)
        return launch
      }
    }})
    navigator.mediaDevices.getUserMedia=async()=>{document.documentElement.dataset.mic='opened';throw Error()}
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const launch=page.getByRole('switch',{name:'Автозапуск'})
  const hints=page.getByRole('switch',{name:'Напоминать о записи'})
  const html=page.locator('html')
  await expect(launch).toBeEnabled()
  await expect(launch).not.toBeChecked()
  await launch.click()
  await expect(launch).toBeChecked()
  await expect(hints).not.toBeChecked()
  await expect(html).not.toHaveAttribute('data-probes',/.+/)
  await launch.click()
  await expect(launch).not.toBeChecked()
  await hints.click()
  await expect(hints).toBeChecked()
  if(process.env.OPENLIFE_BACKGROUND_SCREENSHOT)await page.locator('.background-settings').screenshot({path:process.env.OPENLIFE_BACKGROUND_SCREENSHOT,animations:'disabled'})
  await expect(html).toHaveAttribute('data-notifications','1',{timeout:8000})
  await page.locator('.call-hint').getByRole('button',{name:'Открыть Mini'}).click()
  await expect(page.locator('.ol-mini')).toHaveAttribute('data-state','idle')
  await expect(html).toHaveAttribute('data-probes','4',{timeout:8000})
  await expect(html).toHaveAttribute('data-notifications','1')
  await expect(html).not.toHaveAttribute('data-mic','opened')
  await page.locator('.mini-expand').click()
  await hints.click()
  await expect(hints).not.toBeChecked()
})

test('проверка архива без восстановления: неверный пароль, повтор и смена файла',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.addInitScript(()=>Object.assign(window,{__OPENLIFE_DESKTOP__:true,__TAURI_INTERNALS__:{invoke:async()=>{}}}))
  await fixture(page)
  const paths:string[]=[]
  const counts={recordings:2,transcripts:1,conversation_marks:3,tasks:4}
  await page.route('**/api/v2/desktop/backup**',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:{counts,bytes:1024,waiting:1}})
    paths.push(new URL(r.request().url()).pathname)
    if(paths.length===1)return r.fulfill({status:422,json:{detail:'backup_invalid'}})
    return r.fulfill({json:{counts,bytes:4096}})
  })
  await page.goto(`${origin}/app/settings?section=account`)
  const panel=page.locator('.desktop-backup').filter({hasText:'Резервная копия'})
  await panel.getByRole('button',{name:'Проверить',exact:true}).click()
  const file=panel.getByLabel('Файл OpenLife')
  const password=panel.getByLabel('Пароль копии')
  await file.setInputFiles({name:'sample.openlife',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')})
  await password.fill('wrong-synthetic')
  await password.press('Enter')
  await expect(panel.getByRole('status')).toContainText('Неверный пароль')
  await expect(password).toHaveValue('')
  await password.fill('synthetic-only')
  await panel.getByRole('button',{name:'Проверить файл'}).click()
  await expect(panel.getByRole('status')).toContainText('Записи: 2 · Стенограммы: 1 · Отметки: 3 · Задачи: 4')
  await expect(password).toHaveValue('')
  await file.setInputFiles([])
  await expect(panel.getByRole('status')).toHaveCount(0)
  expect(paths).toEqual(Array(2).fill('/api/v2/desktop/backup/verify'))
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})

test('ручная загрузка через браузер подтверждает выпуск и не запускает установку',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await fixture(page)
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const actions:string[]=[]
  const status={current:'0.12.1',automatic:false,can_install:false,state:'available',latest:'v0.12.2',size:178000000,installer:'OpenLife-Windows-x64.exe'}
  await page.route('**/api/v2/desktop/updates**',r=>{
    if(r.request().method()==='POST'){
      const url=new URL(r.request().url())
      actions.push(url.pathname.split('/').pop()+url.search)
      if(actions.length===1)return r.fulfill({status:409,json:{detail:'installer_unavailable'}})
    }
    return r.fulfill({json:status})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  const button=panel.getByRole('button',{name:'Скачать через браузер'})
  await expect(panel).toContainText(status.installer)
  await expect(panel).toContainText('SHA-256')
  await expect(panel.getByRole('button',{name:/установить при выходе/})).toHaveCount(0)
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('alert')).toContainText('Не удалось открыть загрузку')
  await button.click()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  expect(actions).toEqual(Array(2).fill('installer?tag=v0.12.2&size=178000000'))
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})

test('обновления Desktop включаются явно и отменяются без выхода',async({page})=>{
  await fixture(page)
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const actions:string[]=[]
  const status={current:'0.5.0',automatic:false,can_install:true,state:'idle',size:178000000,latest:''}
  await page.route('**/api/v2/desktop/updates**',r=>{
    if(r.request().method()==='POST'){
      const action=r.request().url().split('/').pop()!
      actions.push(action)
      if(action==='enable') Object.assign(status,{automatic:true,state:'ready',latest:'v0.5.1'})
      if(action==='cancel') status.state='available'
      if(action==='disable') status.automatic=false
    }
    return r.fulfill({json:status})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  await expect(panel.getByText(/Проверка вручную/)).toBeVisible()
  expect(actions).toEqual([])
  await panel.getByRole('button',{name:'Включить автообновления'}).click()
  await expect(panel.getByRole('status')).toContainText('установится при выходе')
  if(process.env.OPENLIFE_UPDATE_SCREENSHOT)await panel.screenshot({path:process.env.OPENLIFE_UPDATE_SCREENSHOT})
  await panel.getByRole('button',{name:'Отменить'}).click()
  await expect(panel.getByRole('button',{name:/Скачать и установить/})).toBeVisible()
  await panel.getByRole('button',{name:'Отключить автообновления'}).click()
  await expect(panel.getByText(/Проверка вручную/)).toBeVisible()
  expect(actions).toEqual(['enable','cancel','disable'])
})

test('Desktop на 390px: ручная установка только для релиза без подписи, повторная проверка возвращает загрузку',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await fixture(page)
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const actions:string[]=[]
  const releases=[
    {state:'available',latest:'v0.5.1',manual_only:true},
    {state:'invalid',latest:'v0.5.2',manual_only:false},
    {state:'available',latest:'v0.5.3',manual_only:false},
    {state:'available',latest:'v0.5.4'},
  ]
  let index=0
  await page.route('**/api/v2/desktop/updates**',r=>{
    if(r.request().method()==='POST'){
      const url=new URL(r.request().url())
      const action=url.pathname.split('/').pop()!
      actions.push(action)
      if(action==='check') index++
      if(action==='download'){
        expect(url.searchParams.get('tag')).toBe('v0.5.4')
        expect(url.searchParams.get('size')).toBe('178000000')
      }
    }
    return r.fulfill({json:{current:'0.5.0',automatic:true,can_install:true,received:0,size:178000000,...releases[index]}})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  const status=panel.getByRole('status')
  const check=panel.getByRole('button',{name:'Проверить сейчас'})
  const automatic=panel.getByRole('button',{name:'Отключить автообновления'})
  const download=panel.getByRole('button',{name:/Скачать и установить/})
  const github=panel.getByRole('button',{name:'Открыть на GitHub'})
  await expect(status).toContainText(/v0\.5\.1.*нет цифровой подписи.*вручную/)
  await expect(automatic).toBeEnabled()
  await expect(download).toHaveCount(0)
  await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await github.click()
  await check.click()
  await expect(status).toContainText('Не удалось подтвердить подлинность')
  await expect(panel).not.toContainText('вручную')
  await expect(github).toHaveCount(0)
  await expect(download).toHaveCount(0)
  await expect(automatic).toBeEnabled()
  for(const version of ['v0.5.3','v0.5.4']){
    await check.click()
    await expect(status).toContainText(`${version} · Доступна новая версия`)
    await expect(download).toBeEnabled()
    await expect(automatic).toBeEnabled()
    await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  }
  await download.click()
  await expect.poll(()=>actions).toEqual(['release','check','check','check','download'])
})

for(const width of [390,1280]) test(`Desktop при лимите GitHub ждёт ручной проверки · ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844})
  await page.emulateMedia({reducedMotion:width===390?'reduce':'no-preference'})
  await page.clock.install()
  await fixture(page)
  await page.addInitScript(theme=>localStorage.setItem('openlife.theme',theme),width===390?'dark':'light')
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const retry_at=Math.floor(await page.evaluate(()=>Date.now())/1000)+60
  const actions:string[]=[]
  await page.route('**/api/v2/desktop/updates**',r=>{
    if(r.request().method()==='POST') actions.push(new URL(r.request().url()).pathname.split('/').pop()!)
    const state=actions.includes('check')?{state:'current'}:{state:'rate_limited',retry_at}
    return r.fulfill({json:{current:'0.14.2',automatic:false,can_install:false,...state}})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  const check=panel.getByRole('button',{name:'Проверить сейчас'})
  await expect(panel.getByRole('status')).toContainText(/GitHub.*после \d\d:\d\d:\d\d/)
  await expect(check).toBeDisabled()
  await expect(panel.getByRole('button',{name:/Скачать/})).toHaveCount(0)
  await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  const github=panel.getByRole('button',{name:'Открыть на GitHub'})
  await panel.getByRole('button',{name:'Включить автопроверку'}).focus()
  await page.keyboard.press('Tab')
  await expect(github).toBeFocused()
  if(process.env.OPENLIFE_UPDATE_SCREENSHOT)await panel.screenshot({path:`${process.env.OPENLIFE_UPDATE_SCREENSHOT}-${width}.png`,animations:'disabled'})
  await page.keyboard.press('Enter')
  await expect.poll(()=>actions).toEqual(['release'])
  await page.clock.fastForward(61000)
  await expect(check).toBeEnabled()
  expect(actions).toEqual(['release'])
  await check.click()
  await expect(panel.getByRole('status')).toContainText('Новых стабильных версий')
  expect(actions).toEqual(['release','check'])
})

test('Desktop после сбоя GET блокирует загрузку до повторного получения версии и размера',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await fixture(page)
  await page.route('**/api/v2/asr/config',r=>r.fulfill({json:{desktop:true,available:false}}))
  const status={current:'0.5.0',automatic:true,can_install:true,received:0,state:'available',latest:'v0.5.1',size:178000000}
  let failNextGet=false
  const downloads:(string|null)[][]=[]
  await page.route('**/api/v2/desktop/updates**',r=>{
    const url=new URL(r.request().url())
    if(r.request().method()==='POST'){
      if(url.pathname.endsWith('/check')) failNextGet=true
      if(url.pathname.endsWith('/download')) downloads.push([url.searchParams.get('tag'),url.searchParams.get('size')])
    }else if(failNextGet){
      failNextGet=false
      Object.assign(status,{latest:'v0.5.2+desktop',size:179000001})
      return r.fulfill({status:503,json:{detail:'temporarily unavailable'}})
    }
    return r.fulfill({json:status})
  })
  await page.goto(`${origin}/app/settings?section=voice`)
  const panel=page.locator('.desktop-updates')
  const download=panel.getByRole('button',{name:/Скачать и установить/})
  await expect(download).toBeEnabled()
  await panel.getByRole('button',{name:'Проверить сейчас'}).click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(download).toBeDisabled()
  await expect(panel.getByRole('status')).toContainText('v0.5.2+desktop',{timeout:6000})
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(download).toBeEnabled()
  await download.click()
  await expect.poll(()=>downloads).toEqual([['v0.5.2+desktop','179000001']])
})

test('загрузка Whisper не переключает модель и не выдаёт согласие',async({page})=>{
  const calls=await fixture(page)
  let active='tiny',installed=false
  let downloaded=false,enabled=false
  await page.route('**/api/v2/desktop/whisper/speakers',route=>{
    expect(route.request().method()).toBe('POST')
    downloaded=true
    return route.fulfill({json:{accepted:true}})
  })
  await page.route('**/api/v2/desktop/speakers?*',route=>{
    expect(route.request().method()).toBe('PUT')
    enabled=new URL(route.request().url()).searchParams.get('enabled')==='true'
    return route.fulfill({json:{enabled}})
  })
  await page.route('**/api/v2/model-key',route=>route.fulfill({json:{desktop:true,enabled:true,models:[]}}))
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{active,speakers:{installed:downloaded,enabled,size:33492848},models:[
    {name:'tiny',installed:true,size:0},{name:'base',installed,size:207557382},
    {name:'small',installed:false,size:639387718},{name:'medium',installed:false,size:1931372882},
  ]}}))
  await page.route('**/api/v2/desktop/whisper/base',route=>{
    if(route.request().method()==='POST')installed=true
    if(route.request().method()==='PUT' && installed)active='base'
    return route.fulfill({json:{}})
  })
  await page.setViewportSize({width:390,height:844})
  await page.goto(`${origin}/app/settings?section=models`)
  const section=page.locator('.whisper-settings')
  await expect(section.getByText('Whisper Medium')).toBeVisible()
  await expect.poll(()=>section.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  if(process.env.OPENLIFE_WHISPER_SCREENSHOT)await section.screenshot({path:process.env.OPENLIFE_WHISPER_SCREENSHOT})
  await section.getByRole('button',{name:'Скачать Whisper Base'}).click()
  const select=section.getByRole('button',{name:'Выбрать Whisper Base'})
  await expect(select).toBeVisible()
  expect(active).toBe('tiny')
  await select.click()
  await expect(section.locator('.whisper-row').filter({hasText:'Whisper Base'})).toContainText('Выбрана')
  const voices=section.locator('.whisper-speakers')
  await voices.getByRole('button',{name:'Скачать'}).click()
  await expect(voices.getByText('Выключено')).toBeVisible()
  await voices.getByRole('button',{name:'Включить'}).click()
  await expect(voices.getByText('Включено')).toBeVisible()
  await voices.getByRole('button',{name:'Выключить'}).click()
  await expect(voices.getByText('Выключено')).toBeVisible()
  expect(active).toBe('base')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
})

test('Desktop возобновляет загрузку Qwen, выбор и разрешения остаются отдельными',async({page})=>{
  const calls=await fixture(page)
  let state='idle',active=false
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{models:[]}}))
  await page.route('**/api/v2/model-key',route=>{
    if(route.request().method()==='PUT'){
      expect(route.request().postDataJSON()).toEqual({provider:'builtin',key:''})
      active=true
    }
    return route.fulfill({json:{desktop:true,builtin:true,enabled:true,provider:active?'builtin':null,models:[]}})
  })
  await page.route('**/api/v2/desktop/ai**',route=>{
    if(route.request().method()==='POST')state=state==='paused'?'done':'downloading'
    if(route.request().method()==='DELETE')state='paused'
    return route.fulfill({json:{installed:state==='done',size:2520000000,partial:state==='paused'?42:0,
      job:state==='downloading'?{state,received:1260000000}:null}})
  })
  await page.setViewportSize({width:360,height:800})
  await page.goto(`${origin}/app/settings?section=models`)
  const card=page.locator('.builtin-ai')
  const click=(name:string)=>card.getByRole('button',{name,exact:true}).click()
  await click('Скачать')
  await expect(card).toContainText('50 %')
  await click('Отменить')
  await click('Продолжить')
  await expect(card.getByRole('button',{name:'Использовать'})).toBeVisible()
  expect(active).toBe(false)
  await click('Использовать')
  await expect(card).toContainText('Выбрана')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
  expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
})

test('Desktop подключает Ollama без ключа и не выдаёт разрешения при подключении',async({page})=>{
  const calls=await fixture(page)
  let attempts=0
  await page.route('**/api/v2/desktop/whisper',route=>route.fulfill({json:{models:[]}}))
  await page.route('**/api/v2/model-key',route=>{
    const req=route.request()
    if(req.method()==='PUT'){
      expect(req.postDataJSON()).toEqual({provider:'ollama',key:''})
      if(++attempts===1)return route.fulfill({status:503,json:{detail:'local_ollama_offline'}})
    }
    const connection={provider:'ollama',models:['demo:3b'],analysis:'demo:3b'}
    return route.fulfill({json:{desktop:true,ollama:true,enabled:true,models:[],
      provider:attempts===2?'ollama':null,connections:attempts===2?[connection]:[]}})
  })
  await page.goto(`${origin}/app/settings?section=models`)
  const connect=page.getByRole('button',{name:'Подключить Ollama'})
  await connect.click()
  await expect(page.getByText(/Запустите Ollama на этом компьютере/)).toBeVisible()
  await connect.click()
  await expect(page.getByRole('combobox',{name:'Анализ и протоколы'})).toHaveValue('demo:3b')
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
})

test('личный ключ проверяется, очищается после ошибки и не включает разрешения', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:680})
  let connected=false
  await page.route('**/api/v2/model-key', route=>{
    const req=route.request()
    if(req.method()==='PUT'){
      if(req.postDataJSON().key!=='sample')return route.fulfill({status:422,json:{detail:'invalid_model_key'}})
      connected=true
    }
    if(req.method()==='DELETE')connected=false
    return route.fulfill({json:{enabled:true,connected,models:connected?['test-model']:[],speech:'whisper'}})
  })
  await page.goto(`${origin}/app/settings?section=models`)
  const input=page.getByLabel('API-ключ')
  const save=page.getByRole('button',{name:'Проверить и подключить'})
  await input.fill('bad')
  await save.click()
  await expect(page.getByText(/Groq не принял ключ/)).toBeVisible()
  await expect(input).toHaveValue('')
  await input.fill('sample')
  await save.click()
  await expect(page.getByText(/Чат · test-model/)).toBeVisible()
  await expect(input).toHaveCount(0)
  expect(calls.filter(path=>path.endsWith('/consent'))).toEqual([])
  page.once('dialog',d=>d.accept())
  await page.getByRole('button',{name:'Удалить ключ'}).click()
  await expect(input).toHaveValue('')
})

test('мой день сохраняет дату, фильтрует поручения и открывает исходную реплику', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  await page.route('**/api/v2/day?*', route => {
    const params = new URL(route.request().url()).searchParams
    const filled = params.get('date') === '2026-03-10' && params.get('highlights') === 'true' && params.has('tz')
    return route.fulfill({json:{
      conversations:filled ? [record] : [], stats:{audio_seconds:8, tasks_confirmed:0, tasks_suggested:1},
      highlights:filled ? [
        {id:'a', recording_id:id, kind:'decision', status:'decision', start:2, label:'Срок согласован', quote},
        {id:'b', recording_id:id, kind:'task', status:'suggested', start:2, label:'Отправить план', quote},
      ] : [],
    }})
  })
  await page.goto(origin+'/app/day?date=2026-03-10')
  await expect(page.getByText('Срок согласован')).toBeVisible()
  await page.getByRole('button',{name:'Предыдущий день'}).click()
  await expect(page.getByText('За этот день нет записей')).toBeVisible()
  await page.goBack()
  await page.getByRole('button',{name:'Поручения',exact:true}).click()
  await expect(page.getByText('Срок согласован')).toHaveCount(0)
  await expect(page.getByText('Отправить план',{exact:true})).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByRole('link',{name:/0:02/}).click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

for(const width of [320,1280]){
  test(`выбор модели с клавиатуры возвращает фокус на кнопку · ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:800})
    await fixture(page)
    await page.route('**/api/v2/chat/config',route=>route.fulfill({json:{models:['test-model'],allowed:true}}))
    await page.goto(origin+'/app/ask')
    await page.getByRole('button',{name:'Выбрать модель'}).press('Enter')
    const options=page.getByRole('group',{name:'Выбор модели'})
    await expect(options.getByRole('button',{name:'test-model'})).toBeEnabled()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(options.getByRole('button',{name:'test-model'})).toBeFocused()
    await page.keyboard.press('Enter')
    const trigger=page.getByRole('button',{name:'Модель: test-model'})
    await expect(trigger).toHaveAttribute('aria-expanded','false')
    await expect(trigger).toBeFocused()
    await expect(trigger).toBeInViewport()
  })
}

test('сравнение встреч показывает отмену, даты и переход к каждой реплике',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:390,height:844})
  const claims=['Решили запустить сайт 15 марта','Запуск перенесли на 20 марта','Запуск отменили'].map((text,i)=>({
    text,stage:['decision','move','cancel'][i],title:`Планирование ${i+1}`,recorded_at:`2026-03-0${i+1}T12:00:00Z`,
    source:{recording_id:`${id.slice(0,-1)}${i}`,segment_id:`s${i}`,start:i*12,quote:text},
  }))
  await page.route('**/api/v2/chat',route=>route.fulfill({contentType:'text/event-stream',
    body:`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims,answer:'В репликах есть отмена — актуальный срок нужно уточнить'})}\n\n`}))
  await page.goto(origin+'/app/ask')
  const field=page.getByLabel('Вопрос по разговорам')
  await field.fill('Как менялся срок запуска сайта за последние три встречи?')
  await field.press('Enter')
  const steps=page.locator('.ask-step')
  await expect(steps).toHaveCount(3)
  await expect(steps.last()).toContainText('Отмена')
  for(const [i,claim] of claims.entries()){
    await expect(steps.nth(i)).toContainText(`Планирование ${i+1} · 0${i+1}.03.2026`)
    await expect(steps.nth(i)).toHaveAttribute('href',`/app/conversations/${claim.source.recording_id}?tab=transcript&t=${i*12}`)
  }
})

for (const kind of ['people','projects']) test(`карточка ${kind}: изменения по веткам со ссылками на реплики`,async ({page})=>{
  await fixture(page)
  if (kind==='people') await page.setViewportSize({width:390,height:844})
  const key='b'.repeat(64)
  const records=[1,2,3].map(n=>({id:id.slice(0,-1)+n,title:`Обсуждение ${n}`,date:`2026-03-0${n}T10:00:00Z`}))
  const first={recording_id:records[0].id,start:12,text:'Запуск в мае'}
  const middle={recording_id:records[1].id,start:18,text:'Запуск в июне'}
  const last={recording_id:records[2].id,start:4,text:'Запуск в июле'}
  const branch={...last,start:24,text:'Запуск в августе'}
  const other={...middle,text:'Бюджет на июнь'}
  const revised={...last,start:32,text:'Бюджет на июль'}
  const a={...first,start:42,text:'Выбрали зал А'}
  const b={...middle,start:45,text:'Выбрали зал Б'}
  const cycle=[{...a,previous:b},{...b,previous:a}]
  if (kind==='projects') cycle.push({...last,start:50,text:'Выбрали зал В',previous:b})
  const points=[
    {...first,tags:['change']},
    ...cycle.map(p=>({...p,tags:['change']})),
    {...first,text:'Изменили место встречи',tags:['change']},
    {...last,previous:middle,tags:['change','related']},
    {...revised,previous:other,tags:['change']},
    {...middle,previous:first,tags:['change','decision']},
    {...branch,previous:middle,tags:['change']},
  ]
  const brief=kind==='projects'?[{...first,kind:'decision'}]:[]
  await page.route(`**/api/v2/connections/${kind}*`,route=>route.fulfill({json:route.request().url().includes('?key=')?
    {records,tasks:[],points,truncated:false,brief}:[{id:key,name:'Маяк',organization:'',count:3,latest:records[2].date}]}))
  await page.goto(`${origin}/app/${kind}?key=${key}`)
  const sections=page.locator('article.connections > section')
  const changes=sections.filter({has:page.getByRole('heading',{name:'Возможные изменения'})})
  const groups=changes.locator('.prep')
  const singles=changes.locator(':scope > a')
  await expect(singles).toHaveCount(1+cycle.length)
  await expect(page.locator('article.connections .meeting-brief')).toHaveCount(0)
  await expect(changes.getByRole('link',{name:/Запуск в мае/})).toHaveCount(2)
  for (const p of cycle) {
    await expect(singles.filter({hasText:p.text})).toHaveAttribute('href',`/app/conversations/${p.recording_id}?tab=transcript&t=${p.start}`)
  }
  await expect(changes.getByRole('link',{name:/Изменили место встречи/})).toHaveCount(1)
  await expect(groups).toHaveCount(3)
  for (const chain of [[first,middle,last],[first,middle,branch],[other,revised]]) {
    const group=groups.filter({hasText:chain[chain.length-1].text})
    await expect(group.locator(':scope > small')).toHaveText(chain.length===3?
      ['Ранее по теме','Затем','Позже']:['Ранее по теме','Позже'])
    const links=group.getByRole('link')
    await expect(links).toHaveCount(chain.length)
    for (const [i,p] of chain.entries()) {
      await expect(links.nth(i)).toContainText(p.text)
      await expect(links.nth(i)).toHaveAttribute('href',`/app/conversations/${p.recording_id}?tab=transcript&t=${p.start}`)
    }
  }
  const related=sections.filter({has:page.getByRole('heading',{name:'Связанные разговоры'})})
  await expect(related.getByRole('link')).toHaveCount(2)
})

test('общие встречи на телефоне: клавиатура и переход к источнику реплики',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:360,height:800})
  const key='a'.repeat(64)
  const brief=[
    {kind:'decision',recording_id:id,title:record.title,date,start:3,text:quote},
    {kind:'task',recording_id:id,title:record.title,date,start:0,text:'Проверить макет',deadline:'2026-03-20'},
  ]
  await page.route('**/api/v2/connections/people*',route=>route.fulfill({json:route.request().url().includes('?key=')?
    {records:[{id,title:record.title,date}],tasks:[],points:[
      {recording_id:id,start:6,text:'Я отправлю макет',tags:['promise']},
    ],truncated:false,brief}
    :[{id:key,name:'Анна Иванова',organization:'',count:1,latest:date}]}))
  await page.goto(`${origin}/app/people?key=${key}`)
  const block=page.locator('article.connections details.meeting-brief')
  const summary=block.locator('summary')
  await expect(summary).toHaveText('Из общих встреч · 2')
  await expect(page.getByRole('heading',{name:'Открытые обещания',exact:true})).toBeVisible()
  const task=block.getByRole('link',{name:/Проверить макет/})
  await expect(task).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=0`)
  await expect(task).toContainText('до 20.03.2026')
  await expect(block.getByText(/другие участники встреч/)).toBeVisible()
  const source=block.getByRole('link',{name:/Решили отправить/})
  await expect(source).toBeVisible()
  await expect(source).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=3`)
  expect(await block.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await summary.press('Enter')
  await expect(source).toBeHidden()
  await summary.press('Space')
  await source.click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('карточка участника ограничивает поиск, диалог можно продолжить или начать заново',async ({page})=>{
  await fixture(page)
  await page.setViewportSize({width:390,height:844})
  const key='a'.repeat(64)
  const thread='0e4b7dea-0b53-4a09-8875-c9e7afd3ddf2'
  const claim={text:quote,source:{recording_id:id,segment_id:'s',start:3,quote}}
  await page.route('**/api/v2/connections/people*',route=>route.fulfill({json:route.request().url().includes('?key=')?
    {records:[{id,title:'План команды',date}],tasks:[],points:[{recording_id:id,text:quote,start:3,tags:['decision']}]}
    :[{id:key,name:'Анна Иванова',count:1,latest:date}]}))
  await page.route('**/api/v2/chat/history?*',route=>route.fulfill({json:[{
    id:'entry',created_at:date,question:'Кто отправит план?',thread_id:thread,context:{connection:key},
    claims:[claim],kind:'grounded',
  }]}))
  const bodies:Record<string,unknown>[]=[]
  await page.route('**/api/v2/chat',route=>{
    bodies.push(route.request().postDataJSON())
    return route.fulfill({contentType:'text/event-stream',body:`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims:[claim]})}\n\n`})
  })
  await page.goto(origin+'/app/people')
  await page.getByRole('button',{name:/Анна Иванова/}).click()
  await expect(page.getByRole('link',{name:/Решили отправить/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=3`)
  await expect(page.locator('article.connections .meeting-brief')).toHaveCount(0)
  await page.getByText('Спросить по этим разговорам').click()
  const field=page.getByLabel('Вопрос по разговорам')
  await field.fill('Что решили?')
  await field.press('Enter')
  await expect(page.locator('.ask-quote')).toContainText(quote)
  expect(bodies[0].connection).toBe(key)
  await page.getByRole('button',{name:'История',exact:true}).click()
  await page.locator('.ask-history summary').click()
  await page.getByText('Продолжить диалог').click()
  await field.fill('А когда?')
  await field.press('Enter')
  await expect(page.locator('.ask-quote')).toHaveCount(2)
  expect(bodies[1]).toMatchObject({connection:key,thread_id:thread,previous_questions:['Кто отправит план?']})
  await page.getByText('Новый чат').click()
  await expect(page.locator('.ask-quote')).toHaveCount(0)
  await expect(page.getByText('Выбранные разговоры')).toHaveCount(0)
})

test('обзор недели разделяет проекты и показывает ближайшие сроки со ссылками на реплики',async({page},info)=>{
  const calls=await fixture(page)
  const point={recording_id:id,start:42}
  const projects=[
    {name:'Галерея',count:3,items:[
      {...point,kind:'next',label:'Согласовать макеты афиши',assignee:'Анна',deadline:'2026-03-19'},
      {...point,kind:'next',label:'Подтвердить дату монтажа',assignee:'Иван',deadline:'2026-03-16',start:16},
      {...point,kind:'next',label:'Утвердить смету',deadline:'2026-03-20',start:58},
      {...point,kind:'change',label:'Открытие выставки перенесли на 20 марта.',start:95},
      {...point,kind:'question',label:'Кто проведёт первую экскурсию?',start:113},
      {...point,kind:'done',label:'Передать текст в печать',start:132},
    ]},
    {name:'Мастерская',count:1,items:[{...point,kind:'decision',label:'Решили открыть набор в мае.'}]},
  ]
  await page.route('**/api/v2/day?*',route=>route.fulfill({json:{
    conversations:[record],stats:{audio_seconds:142,tasks_confirmed:4},digest:[],projects,
  }}))
  await page.goto(origin+'/app/day?date=2026-03-15&view=digest&period=week')
  const review=page.getByRole('region',{name:'По проектам'})
  await expect(review.getByRole('link').first()).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=16`)
  await expect(review.getByRole('link').first()).toContainText('Иван · срок 16 марта')
  await expect(review.getByText('Решили открыть набор в мае.')).toBeHidden()
  await expect(page.getByText('В записях пока нет решений, поручений и вопросов')).toHaveCount(0)
  for(const width of [1280,390]){
    await page.setViewportSize({width,height:930})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    if(process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS==='1')await review.screenshot({path:info.outputPath(`weekly-${width}.png`),animations:'disabled'})
  }
  await review.getByRole('button',{name:/Показать ещё/}).click()
  await expect(review.getByText('Утвердить смету')).toBeVisible()
  await review.getByText('Мастерская').click()
  await expect(review.getByText('Решили открыть набор в мае.')).toBeVisible()
  expect(calls).not.toContain('/v2/chat')
})

test('общая тема связывает цитаты и переносит в чат черновик с периодом', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:740})
  await page.route('**/api/v2/day?*',route => route.fulfill({json:{
    conversations:[record,{...record,id:'previous',recorded_at:'2026-03-09T12:00:00Z'}],
    stats:{audio_seconds:16,tasks_confirmed:0},digest:[],themes:[{word:'выставка',count:2}],
    threads:{выставка:[
      {recording_id:'previous',segment_id:'a',kind:'open_question',quote:'Когда выставка?',start:3},
      {recording_id:id,segment_id:'b',kind:'decision',quote:'Решили открыть выставку в мае.',start:6},
    ]},
  }}))
  await page.goto(origin+'/app/day?date=2026-03-10&view=digest&period=week')
  await page.getByRole('button',{name:/выставка 2/}).click()
  await expect(page.locator('.topic-thread a')).toHaveCount(2)
  await expect(page.locator('.topic-thread a').first()).toContainText('Вопрос · Когда выставка?')
  await expect(page.locator('.topic-thread a').last()).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=6`)
  await page.getByRole('button',{name:'Спросить по теме'}).click()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue('Что обсуждали по теме «выставка»?')
  await expect(page.getByLabel('Период поиска')).toHaveValue('2026-03-10:week')
  expect(calls).not.toContain('/v2/chat')
  expect(decodeURI(page.url())).not.toContain('выставка')
})

test('итоги дня отделяют предложения от поручений и запрашивают AI только по кнопке', async ({page,context}) => {
  await fixture(page)
  await context.grantPermissions(['clipboard-write','clipboard-read'])
  let requests = 0
  await page.route('**/api/v2/day?*', route => route.fulfill({json:{
    conversations:[record], stats:{audio_seconds:8,tasks_confirmed:1,tasks_suggested:1}, ai_allowed:true,
    digest:[
      {id:'a',recording_id:id,kind:'task',status:'accepted',assignee:'Анна',deadline:'2026-03-13',start:2,label:'Отправить план',quote},
      {id:'b',recording_id:id,kind:'task',status:'suggested',start:2,label:'Обсудить сроки',quote},
      {id:'c',recording_id:id,kind:'question',status:'open_question',start:2,label:'Какой тираж?',quote},
    ],
  }}))
  await page.route('**/api/v2/day/focus?*', route => {
    requests++
    return route.fulfill({json:{ids:['c']}})
  })
  await page.goto(origin+'/app/day?date=2026-03-10')
  await page.getByRole('button',{name:'Итоги дня'}).click()
  await expect(page.locator('.day-digest section').filter({hasText:'На рассмотрении'})).toContainText('Обсудить сроки')
  await expect(page.getByText('Принято · Анна · до 13.03.2026')).toBeVisible()
  const task = page.locator('.day-digest section').filter({hasText:'Что предстоит сделать'})
  await task.getByText('Реплика',{exact:true}).click()
  await expect(task.locator('blockquote')).toHaveText(quote)
  await expect(task.getByRole('link')).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=2`)
  await page.getByRole('button',{name:'Скопировать итоги'}).click()
  await expect(page.getByText('Скопировано')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Какой тираж? · План команды · 0:02')
  expect(requests).toBe(0)
  await page.getByRole('button',{name:'Выделить главное с AI'}).click()
  await expect(page.locator('.day-digest section').first()).toContainText('Какой тираж?')
  await expect(page.getByText('Какой тираж?',{exact:true})).toHaveCount(1)
  expect(requests).toBe(1)
})

test('приветствие, обзор пятницы и новые записи не требуют совпадений в репликах', async ({page}) => {
  const calls = await fixture(page)
  await page.clock.setFixedTime(new Date(2026, 2, 15, 12))
  await page.route('**/api/v2/day?*', route => {
    expect(new URL(route.request().url()).searchParams.get('date')).toBe('2026-03-13')
    return route.fulfill({json:{conversations:[{...record, recorded_at:'2026-03-13T10:00:00Z'}],stats:{tasks_confirmed:2}}})
  })
  await page.goto(origin+'/app/ask')
  const field = page.getByLabel('Вопрос по разговорам')
  for (const [question, answer] of [['привет','Привет!'], ['как дела','Всё хорошо'], ['Привет, как у тебя дела?', 'Всё хорошо'], ['что было в пятницу','13 марта'], ['так друже что нового','Открытие выставки']]) {
    await field.fill(question)
    await field.press('Enter')
    await expect(page.locator('.ask-turn').last().locator('.ask-reply')).toContainText(answer)
  }
  await expect(page.getByRole('link',{name:'Открыть итоги дня'})).toHaveAttribute('href','/app/day?date=2026-03-13&view=digest')
  expect(calls).not.toContain('/v2/chat')
})

test('план дня связывает обещание с задачей и встречей без запроса к модели',async ({page})=>{
  const calls = await fixture(page)
  await page.setViewportSize({width:360,height:740})
  const starts = new Date(2026,2,10,14,30).toISOString()
  await page.route('**/api/v2/briefing/today?*',route=>route.fulfill({json:{
    today:'2026-03-10',
    reminders:[{id:'a',recording_id:id,start:42,description:'Отправлю макеты',deadline:'2026-03-10'}],
    pending:[{task_id:'a',recording_id:id,start:42,text:'Отправлю макеты',recipient:'Анне',deadline:'2026-03-10'},
      {task_id:null,recording_id:id,start:73,text:'Проверю смету',deadline:null,status:'suggested'}],
    appointments:[{id:'demo',title:'Презентация',starts}],
  }}))
  await page.goto(origin+'/app/ask')
  await page.getByRole('button',{name:'Что мне сегодня нужно сделать?'}).click()
  const field = page.getByLabel('Вопрос по разговорам')
  await field.press('Enter')
  await expect(page.getByRole('link',{name:/Отправлю макеты/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=42`)
  await expect(page.locator('.ask-reply')).toContainText('Кому: Анне')
  await expect(page.getByRole('link',{name:/Без срока.*Проверю смету/})).toBeVisible()
  await expect(page.getByRole('link',{name:/14:30.*Презентация/})).toHaveAttribute('href','/app/day?calendar=1&event=demo')
  expect(calls).not.toContain('/v2/chat')
})

test('открытые обещания видны до первой записи дня, чат учитывает местный понедельник без AI',async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:680})
  await page.clock.setFixedTime(new Date(2026,2,15,12))
  const plan = {truncated:false,items:[{recording_id:id,segment_id:'x',task_id:'t',version:7,start:15,observed_at:date,
    text:'Я отправлю афишу до среды.',status:'suggested',title:'Выставка',deadline:null}]}
  let done = false
  await page.route(`**/api/v2/meetings/${id}/changes`,route => {
    const body = route.request().postDataJSON()
    expect(body).toMatchObject({op:'task',version:plan.items[0].version,data:{id:'t'}})
    if (body.data.patch.status === 'accepted') {
      plan.items[0].status = 'accepted'
      plan.items[0].version++
    } else if (body.data.patch.status === 'done') done = true
    return route.fulfill({json:{}})
  })
  await page.route('**/api/v2/day?*',route => {
    expect(new URL(route.request().url()).searchParams.get('plan')).toBe('true')
    return route.fulfill({json:{conversations:[],stats:{},plan:done ? {items:[]} : plan}})
  })
  await page.goto(origin+'/app/day')
  await expect(page.getByRole('link',{name:/Я отправлю афишу/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=15`)
  await page.getByRole('button',{name:'Принять',exact:true}).click()
  await expect(page.getByRole('button',{name:'Выполнено'})).toBeVisible()
  await page.route('**/api/v2/memory/commitments?*',route => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('since')).toBe(new Date(2026,2,9).toISOString())
    expect(params.get('until')).toBe(new Date(2026,2,16).toISOString())
    return route.fulfill({json:plan})
  })
  await page.goto(origin+'/app/ask')
  await page.getByLabel('Вопрос по разговорам').fill('Что я обещал сделать на этой неделе?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-reply')).toContainText('Я отправлю афишу до среды')
  expect(calls).not.toContain('/v2/chat')
  await page.goto(origin+'/app/day')
  await page.getByRole('button',{name:'Выполнено'}).click()
  await expect.poll(() => done).toBe(true)
  await expect(page.getByRole('heading',{name:'За этот день нет записей'})).toBeVisible()
  await expect(page.locator('.day-promises')).toHaveCount(0)
})

test('история показывает цитаты и вставляет вопрос без повторного запроса к модели',async ({page}) => {
  const calls = await fixture(page)
  const question = 'Когда отправить план?'
  await page.route('**/api/v2/chat/history?*',route => route.fulfill({json:[{
    id:'h',question,created_at:date,claims:[{text:quote,source:{recording_id:id,start:2}}],
  }]}))
  await page.goto(origin+'/app/ask')
  await page.getByRole('button',{name:'История',exact:true}).click()
  const dialog = page.getByRole('dialog',{name:'История поиска по памяти'})
  await dialog.locator('summary').click()
  await expect(dialog.getByRole('link')).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=2`)
  await dialog.getByRole('button',{name:'Вставить вопрос'}).click()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue(question)
  expect(calls).not.toContain('/v2/chat')
})

test('поиск по памяти учитывает локальный день и открывает нужную запись', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:320,height:680})
  const queries: Record<string,unknown>[] = []
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v2/chat/config', route => route.fulfill({json:{allowed:true,models:['primary','second-model']}}))
  await page.route('**/api/v2/chat', async route => {
    expect(route.request().headers().accept).toBe('text/event-stream')
    queries.push(route.request().postDataJSON())
    await pending
    const claims = [
      {text:'Обсудили план.',title:'Планёрка',recorded_at:date,source:{recording_id:'other',segment_id:'x',start:2}},
      {text:quote,title:record.title,recorded_at:date,source:{recording_id:id,segment_id:'row',start:2}},
    ]
    const events = claims.map(c => `event: citation\ndata: ${JSON.stringify(c)}\n\n`)
    const answer = route.request().postDataJSON().mode === 'llm' ? 'План отправят в пятницу' : undefined
    events.push(`event: answer\ndata: ${JSON.stringify({kind:'grounded',claims,answer})}\n\n`)
    return route.fulfill({contentType:'text/event-stream',body:events.join('')})
  })
  await page.goto(origin+'/app/ask?date=2026-03-10')
  await page.getByLabel('Вопрос по разговорам').fill('Что решили по плану?')
  await page.getByRole('button',{name:'Задать вопрос'}).click()
  await expect(page.getByRole('status',{name:'Подбираем ответ'})).toBeVisible()
  await expect(page.getByText('Что решили по плану?')).toBeVisible()
  await expect(page.getByLabel('Вопрос по разговорам')).toHaveValue('')
  release()
  await expect(page.locator('.ask-quote')).toHaveCount(2)
  await expect(page.locator('.ask-quote').last()).toContainText(quote)
  const bounds = await page.evaluate(() => ({
    since:new Date(2026,2,10).toISOString(), until:new Date(2026,2,11).toISOString(),
  }))
  expect(queries[0]).toMatchObject({mode:'extractive',...bounds})
  expect(queries[0]).not.toHaveProperty('model')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByLabel('Период поиска').selectOption('all')
  await page.getByRole('button',{name:'Выбрать модель'}).click()
  await page.getByRole('button',{name:'second-model'}).click()
  await page.getByLabel('Вопрос по разговорам').fill('Когда отправить план?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect.poll(() => queries.length).toBe(2)
  expect(queries[1].mode).toBe('llm')
  expect(queries[1].model).toBe('second-model')
  expect(queries[1]).not.toHaveProperty('since')
  await expect(page.locator('.ask-quote')).toHaveCount(4)
  await expect(page.locator('.ask-reply p')).toContainText('План отправят в пятницу')
  await page.getByLabel('Вопрос по разговорам').fill('А кто именно?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-quote')).toHaveCount(6)
  expect(queries[2].previous_questions).toEqual(['Когда отправить план?'])
  await page.getByRole('link',{name:/План команды/}).last().click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('заметки к файлу работают на телефоне без API и сохраняют время в TXT', async ({page}) => {
  const requests: string[] = []
  page.on('request', r => { if (r.url().includes('/api/')) requests.push(r.url()) })
  await page.setViewportSize({width:320,height:680})
  await page.goto(origin+'/example')
  await page.getByLabel('Локальный аудиофайл').setInputFiles({name:'Диктофон.wav',mimeType:'audio/wav',buffer:silentWav()})
  const audio = page.locator('#notebook audio')
  await expect(audio).toHaveJSProperty('duration',8)
  const slider = page.getByRole('slider',{name:'Позиция воспроизведения'})
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await expect(audio).toHaveJSProperty('currentTime',3)
  await page.getByLabel('Заметка',{exact:true}).fill('Макет')
  await audio.evaluate((el: HTMLAudioElement) => {el.currentTime = 6})
  await page.getByRole('button',{name:'Добавить заметку'}).click()
  await page.getByRole('button',{name:'Изменить заметку 0:03'}).click()
  await page.getByLabel('Текст заметки').fill('Отправить макет')
  await page.getByRole('button',{name:'Сохранить заметку'}).click()
  await page.getByRole('button',{name:'Удалить заметку 0:03'}).click()
  await expect(page.getByText('Отправить макет',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Вернуть',exact:true}).click()
  await page.getByRole('button',{name:'Назад на 10 секунд'}).click()
  await expect(audio).toHaveJSProperty('currentTime',0)
  await page.getByRole('button',{name:'0:03',exact:true}).click()
  await expect(audio).toHaveJSProperty('currentTime',3)
  const file = page.waitForEvent('download')
  await page.getByRole('button',{name:'Скачать заметки TXT'}).click()
  expect(await readFile(await (await file).path(),'utf8')).toContain('[0:03] Отправить макет')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(requests).toEqual([])
})

test('поиск с клавиатуры открывает нужную секунду и выделяет реплику', async ({page}) => {
  await fixture(page)
  await page.route('**/api/v2/search/global', route => route.fulfill({json:{
    conversations:[record], transcripts:[{recording_id:id,segment_id:'row',text:quote,start:2,end:6}],
  }}))
  await page.goto(origin+'/app')
  await expect(page.getByText('План команды').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  const input = page.getByRole('combobox',{name:'Поисковый запрос'})
  await input.fill('план')
  await expect(page.getByRole('option')).toHaveCount(2)
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
  await expect(page.locator('audio').first()).toHaveJSProperty('currentTime',2)
  await page.getByRole('slider',{name:'Позиция воспроизведения'}).press('ArrowRight')
  await expect(page.locator('audio').first()).toHaveJSProperty('currentTime',3)
})

test('на телефоне дополнительные разделы доступны через плюс и закрываются по Escape', async ({page}) => {
  await fixture(page)
  await page.route('**/api/v2/day?*',route=>route.fulfill({json:{conversations:[],highlights:[]}}))
  await page.setViewportSize({width:320,height:640})
  await page.goto(origin+'/app')
  const nav = page.getByRole('navigation',{name:'Быстрая навигация'})
  const more = nav.getByRole('button',{name:'Все разделы'})
  await more.click()
  await expect(nav.getByRole('link',{name:'Мой день'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.click()
  await nav.getByRole('link',{name:'Мой день'}).click()
  await expect(page).toHaveURL(/\/app\/day$/)
  await expect(more).toHaveAttribute('aria-expanded','false')
  await expect(page.getByRole('button',{name:'Предыдущий день'})).toBeEnabled()
})

for (const scenario of [
  {question:'Что я просрочила?',due:'overdue',deadline:'2026-03-14'},
  {question:'Что я ещё не выполнил?',due:'all',active:true},
  {question:'Какие обещания я еще не выполнила?',due:'all',active:true,empty:true},
  {question:'Что я обещала на сегодня?',due:'today',deadline:'2026-03-15'},
  {question:'Что я обещал сделать на сегодня?',due:'today',deadline:'2026-03-15'},
  {question:'Что я пообещал на сегодня?',due:'today',deadline:'2026-03-15'},
  {question:'Что я обещал сегодня?',due:'all',recordedToday:true},
  {question:'Какие у меня невыполненные обещания сегодня?',due:'all',active:true,recordedToday:true},
]) {
  test(`обещания без модели: ${scenario.question}`,async ({page})=>{
    const calls = await fixture(page)
    await page.clock.setFixedTime(new Date('2026-03-15T12:00:00Z'))
    const requests:URLSearchParams[] = []
    const item = {recording_id:id,segment_id:'x',start:2,observed_at:date,
      text:'Я отправлю макет',status:'accepted',title:'План команды',deadline:scenario.deadline ?? null}
    await page.route('**/api/v2/memory/commitments?*',route=>{
      expect(route.request().method()).toBe('GET')
      requests.push(new URL(route.request().url()).searchParams)
      return route.fulfill({json:{items:scenario.empty?[]:[item],truncated:false}})
    })
    await page.goto(origin+'/app/ask')
    const local = await page.evaluate(()=>{
      const start = new Date()
      start.setHours(0,0,0,0)
      const end = new Date(start)
      end.setDate(end.getDate()+1)
      return {tz:Intl.DateTimeFormat().resolvedOptions().timeZone,since:start.toISOString(),until:end.toISOString()}
    })
    const input = page.getByLabel('Вопрос по разговорам')
    await input.fill(scenario.question)
    await input.press('Enter')
    const reply = page.locator('.ask-reply')
    if (scenario.empty) {
      await expect(reply).toContainText('не нашёл принятых или взятых в работу обещаний без отметки о выполнении')
      await expect(page.getByRole('link',{name:'Открыть разговоры',exact:true})).toHaveAttribute('href','/app/conversations')
    } else {
      if (scenario.active) await expect(reply).toContainText('без отметки о выполнении')
      const source = page.getByRole('link',{name:/Я отправлю макет/})
      await expect(source).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=2`)
      if (scenario.deadline) await expect(source).toContainText(`срок ${scenario.deadline.split('-').reverse().join('.')}`)
      const name = scenario.active?'Открыть все обещания':'Открыть обещания'
      await expect(page.getByRole('link',{name,exact:true})).toHaveAttribute('href',`/app/tasks?view=promises&due=${scenario.due}`)
    }
    expect(requests).toHaveLength(1)
    const [params] = requests
    expect(params.get('tz')).toBe(local.tz)
    expect(params.get('due')).toBe(scenario.due)
    expect(params.get('active_only')).toBe(scenario.active?'true':null)
    expect(params.get('since')).toBe(scenario.recordedToday?local.since:null)
    expect(params.get('until')).toBe(scenario.recordedToday?local.until:null)
    expect(calls).not.toContain('/v2/chat')
  })
}

test('обещания на телефоне: от вопроса к срокам и исходной реплике', async ({page}) => {
  const calls = await fixture(page)
  await page.setViewportSize({width:320,height:740})
  const item = {recording_id:id,segment_id:'x',start:2,observed_at:date,recipient:'Анне',
    text:'Я отправлю Анне макет',status:'accepted',title:'План команды',deadline:null}
  await page.route('**/api/v2/memory/commitments?*',route=>{
    const params = new URL(route.request().url()).searchParams
    expect(params.get('tz')).toBeTruthy()
    return route.fulfill({json:{items:params.get('due')==='today'?[]:[item],truncated:false}})
  })
  await page.goto(origin+'/app/ask')
  await page.getByLabel('Вопрос по разговорам').fill('Что и кому я обещал?')
  await page.getByLabel('Вопрос по разговорам').press('Enter')
  await expect(page.locator('.ask-reply')).toContainText('Кому: Анне')
  expect(calls).not.toContain('/v2/chat')
  await page.getByRole('link',{name:'Открыть обещания'}).click()
  await page.getByRole('button',{name:'Сегодня',exact:true}).click()
  await expect(page.getByText('Нет обещаний с таким сроком')).toBeVisible()
  await page.getByRole('button',{name:'Без срока'}).click()
  await page.reload()
  await expect(page.getByRole('button',{name:'Без срока'})).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.promise-list')).toContainText('Кому: Анне')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.locator('.promise-list a').click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('задачи на телефоне: смена статуса, фильтр и переход к источнику', async ({page}) => {
  await fixture(page)
  await page.setViewportSize({width:360,height:800})
  let done = false
  await page.route('**/api/v2/meetings/tasks?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scope')
    return route.fulfill({json:(scope === 'done') === done ? [{
      id:'task', meeting:id, version:1, title:record.title, text:'Отправить макет', start:2,
      assignee:'Анна', deadline:'2025-01-01', status:done ? 'done' : 'accepted',
    }] : []})
  })
  await page.route(`**/api/v2/meetings/${id}/changes`, route => {
    expect(route.request().postDataJSON()).toEqual({version:1,op:'task',data:{id:'task',patch:{status:'done'}}})
    done = true
    return route.fulfill({json:{version:2}})
  })
  await page.goto(origin+'/app')
  await page.getByRole('navigation',{name:'Быстрая навигация'}).getByRole('link',{name:'Задачи'}).click()
  await page.getByLabel('Статус: Отправить макет').selectOption('done')
  await expect(page.getByText('Здесь пока нет задач')).toBeVisible()
  await page.getByRole('button',{name:'Готовые',exact:true}).click()
  await expect(page.getByLabel('Статус: Отправить макет')).toHaveValue('done')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link',{name:'Источник · 0:02'}).click()
  await expect(page.locator('.transcript-line.current')).toContainText(quote)
})

test('архив: одни пробелы не превращают пустое избранное в неудачный поиск', async ({page}) => {
  await fixture(page)
  const titles: (string | null)[] = []
  await page.route('**/api/v2/conversations?*', route => {
    titles.push(new URL(route.request().url()).searchParams.get('title'))
    return route.fulfill({json:[]})
  })
  await page.goto(origin+'/app/favorites')
  const search = page.getByPlaceholder('Найти разговор')
  await search.fill('План')
  await expect(page.getByText('Разговоры не найдены')).toBeVisible()
  await search.fill('   ')
  await expect(page.getByText('В избранном пока пусто')).toBeVisible()
  await expect(page.getByRole('button',{name:'Сбросить фильтры'})).toHaveCount(0)
  expect(titles.slice(-2)).toEqual(['План', null])
})

for (const status of [200, 500]) {
  test(`архив: запоздалый ответ поиска ${status} не меняет список после сброса`, async ({page}) => {
    await fixture(page)
    const oldURL = new URL('/api/v2/conversations', origin)
    oldURL.search = new URLSearchParams({limit:'21', title:'Старый'}).toString()
    const delivered: unknown[] = []
    await page.exposeFunction('archiveBodyRead', (value: unknown) => delivered.push(value))
    await page.addInitScript(expected => {
      const fetch = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : new URL(input, location.href).href
        if (url !== expected) return fetch(input, init)
        // Только старый поиск игнорирует отмену. Отмечаем чтение тела самим API-клиентом.
        const response = await fetch(input, {...init, signal:null})
        const read = response.json.bind(response)
        response.json = async () => {
          const body = await read()
          const probe = window as typeof window & {archiveBodyRead: (value: unknown) => Promise<number>}
          requestAnimationFrame(() => requestAnimationFrame(() => {
            void probe.archiveBodyRead({status:response.status, body})
          }))
          return body
        }
        return response
      }
    }, oldURL.href)

    const current = [{...record,id:'new',title:'Новая встреча'}, record]
    let hold!: (route: Route) => void
    const pending = new Promise<Route>(resolve => { hold = resolve })
    let searching = false
    await page.route('**/api/v2/conversations?*', route => {
      if (route.request().url() === oldURL.href) {
        searching = true
        return hold(route)
      }
      return route.fulfill({json:searching ? current : [record]})
    })
    await page.goto(origin+'/app/conversations')
    const list = page.locator('.conversation-list')
    const titles = list.locator('.conv-title')
    await expect(titles).toHaveText([record.title])
    await page.getByPlaceholder('Найти разговор').fill('Старый')
    const delayed = await pending
    await expect(list).toHaveAttribute('aria-busy','true')
    await page.getByRole('button',{name:'Сбросить фильтры'}).click()
    await expect(titles).toHaveText(current.map(row => row.title))
    await expect(list).toHaveAttribute('aria-busy','false')

    const body = status === 200 ? [{...record,id:'old',title:'Старый разговор'}] : {detail:'unavailable'}
    await delayed.fulfill({status,json:body})
    await expect.poll(() => delivered).toEqual([{status,body}])
    await expect(titles).toHaveText(current.map(row => row.title))
    await expect(list.getByText('Не удалось открыть разговоры')).toHaveCount(0)
    await expect(list).toHaveAttribute('aria-busy','false')
  })
}

test.describe('архив: локальные календарные дни', () => {
  test.use({timezoneId:'Europe/Berlin'})

  test('стрелки переводят календарь на новый месяц после перевода часов', async ({page}) => {
    await fixture(page)
    await page.clock.setFixedTime(new Date('2021-10-31T12:00:00Z'))
    await page.goto(origin+'/app/conversations')
    await page.getByRole('button',{name:'Дата формирования'}).click()
    const menu = page.getByRole('dialog',{name:'Дата формирования'})
    await menu.locator('.dtb-day.today').press('ArrowRight')
    await expect(menu.locator('.dtb-head')).toContainText('Ноябрь 2021')
    await expect(menu.locator('.dtb-day:focus:not(.out)')).toHaveText('1')
    await page.keyboard.press('ArrowUp')
    await expect(menu.locator('.dtb-head')).toContainText('Октябрь 2021')
    await expect(menu.locator('.dtb-day:focus:not(.out)')).toHaveText('25')
    await page.keyboard.press('ArrowDown')
    await expect(menu.locator('.dtb-head')).toContainText('Ноябрь 2021')
    await expect(menu.locator('.dtb-day:focus:not(.out)')).toHaveText('1')
    await page.keyboard.press('ArrowLeft')
    await expect(menu.locator('.dtb-head')).toContainText('Октябрь 2021')
    await expect(menu.locator('.dtb-day:focus:not(.out)')).toHaveText('31')
  })

  test('дата встречи: переход через Новый год сохраняет выбранное время', async ({page}) => {
    await fixture(page)
    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00Z'))
    await page.goto(origin+'/app/upload')
    await page.getByLabel('Аудиофайлы').setInputFiles({
      name:'meeting.wav',mimeType:'audio/wav',buffer:silentWav(),
    })
    await page.getByRole('button',{name:'Настроить',exact:true}).click()
    const trigger = page.getByRole('button',{name:'Дата и время',exact:true})
    await trigger.click()
    const calendar = page.getByRole('dialog',{name:'Дата и время'})
    await calendar.locator('[aria-label="Часы"]').getByText('09',{exact:true}).click()
    const minutes = calendar.locator('[aria-label="Минуты"]')
    await minutes.getByText('35',{exact:true}).click()
    await calendar.locator('.dtb-day.today').press('ArrowRight')
    await expect(calendar.locator('.dtb-head')).toContainText('Январь 2027')
    await expect(calendar.locator('.dtb-day:focus:not(.out)')).toHaveText('1')
    await page.keyboard.press('Enter')
    await expect(trigger).toContainText('01.01.2027 09:35')
    await minutes.getByText('45',{exact:true}).click()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(trigger).toContainText('01.01.2027 09:45')
  })

  for (const [day,since,until,width] of [
    ['2026-03-29','2026-03-28T23:00:00.000Z','2026-03-29T22:00:00.000Z',390],
    ['2026-10-25','2026-10-24T22:00:00.000Z','2026-10-25T23:00:00.000Z',1280],
  ] as const) {
    test(`избранное: границы ${day} и сброс даты, названия и курсора`, async ({page}) => {
      await fixture(page)
      await page.setViewportSize({width,height:844})
      await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`))
      const queries: URLSearchParams[] = []
      const rows = Array.from({length:21},(_,i)=>({...record,id:`row-${i}`,title:`План ${i}`}))
      await page.route('**/api/v2/conversations?*', route => {
        const params = new URL(route.request().url()).searchParams
        queries.push(params)
        const matches = params.has('created_since') && params.has('title')
        return route.fulfill({json:matches ? (params.has('after_id') ? rows.slice(20) : rows) : []})
      })
      await page.goto(origin+'/app/favorites')
      const search = page.getByPlaceholder('Найти разговор')
      const dateBox = page.getByRole('button',{name:'Дата формирования'})
      await search.fill('План')
      await dateBox.click()
      await page.locator('.dtb-day.today').click()
      await expect(dateBox).toContainText(day.split('-').reverse().join('.'))
      await page.getByRole('button',{name:'Показать ещё'}).click()
      await expect(page.locator('.conv-card')).toHaveCount(21)
      expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
        title:'План',bookmarked_only:'true',created_since:since,created_until:until,after_id:'row-19',
      })
      await page.getByRole('button',{name:'Сбросить фильтры'}).press('Space')
      await expect(search).toHaveValue('')
      await expect(search).toBeFocused()
      await expect(dateBox).toContainText('Выберите дату')
      await expect(page.getByText('В избранном пока пусто')).toBeVisible()
      expect(Object.fromEntries(queries.at(-1)!)).toEqual({limit:'21',bookmarked_only:'true'})
    })
  }
})

test('архив: после сброса фильтров с клавиатуры можно сразу набрать новый запрос', async ({page}) => {
  await fixture(page)
  await page.goto(origin+'/app/favorites')
  const search = page.getByPlaceholder('Найти разговор')
  await search.fill('План')
  const reset = page.getByRole('button',{name:'Сбросить фильтры'})
  await reset.focus()
  await page.keyboard.press('Enter')
  await expect(reset).toHaveCount(0)
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await page.keyboard.type('demo')
  await expect(search).toHaveValue('demo')
})

test('архив сохраняет фильтры при догрузке и сбрасывает курсор при новом поиске', async ({page}) => {
  await fixture(page)
  const rows = Array.from({length: 21}, (_, i) => ({...record, id:`id-${i}`, title:`План ${i}`}))
  const queries: URLSearchParams[] = []
  await page.route('**/api/v2/conversations?*', route => {
    const params = new URL(route.request().url()).searchParams
    queries.push(params)
    if (params.get('title') === 'Новый') return route.fulfill({json:[]})
    return route.fulfill({json:params.has('after_id') ? rows.slice(20) : rows})
  })
  await page.goto(origin+'/app/favorites')
  const search = page.getByPlaceholder('Найти разговор')
  await search.fill('План')
  await page.getByRole('button',{name:'Показать ещё'}).click()
  await expect(page.getByRole('link',{name:'План 20',exact:true})).toBeVisible()
  await expect(page.locator('.conv-card')).toHaveCount(21)
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
    title:'План', bookmarked_only:'true', after_id:'id-19', after_time:date,
  })
  await search.fill('Новый')
  await expect(page.getByText('Разговоры не найдены')).toBeVisible()
  expect(queries.at(-1)!.has('after_id')).toBe(false)
  await expect(page.locator('.conv-card')).toHaveCount(0)
})

test('утренняя сводка обновляется после начала встречи и скрывается при пустом плане',async({page})=>{
  await fixture(page)
  await page.clock.install({time:new Date('2026-03-10T09:00:00')})
  const event={id:'next',title:'Встреча редакции',starts:'2026-03-10T09:02:00'}
  let first=true
  await page.route('**/api/v2/briefing?*',async route=>{
    const morning={event:first?event:null,tasks:[],promises:[]}
    first=false
    await route.fulfill({json:{hour:9,today:'2026-03-10',reminders:[],morning}})
  })
  await page.goto(origin+'/app')
  const summary=page.getByRole('region',{name:'Утренняя сводка'})
  await expect(summary.getByText('Встреча редакции')).toBeVisible()
  await page.clock.fastForward(125000)
  await expect(summary).toHaveCount(0)
})

for (const width of [390, 1280]) {
  test(`источник поручения с совпадающим временем · ${width}px`, async ({page}, info) => {
    await page.setViewportSize({width, height:844})
    const theme = width === 390 ? 'dark' : 'light'
    await page.addInitScript(value => localStorage.setItem('openlife.theme',value),theme)
    await page.emulateMedia({colorScheme:theme, reducedMotion:width === 390 ? 'reduce' : 'no-preference'})
    await fixture(page)
    const task = {id:'action', text:'Отправить отчёт до 26.12.2026', source:'a', start:2, deadline:'2026-12-26', assignee:'Анна'}
    const original = 'Отправить отчёт до 25.12.2026'
    await page.route(`**/api/v2/meetings/${id}`,route => route.fulfill({json:{
      ...record, date, duration:8, version:2, participants:[], mapping:{}, tasks:[task], analysis:[], comments:[], turns:[],
      info:{description:'',analysis:true,tracks:[],template_spec:{...spec,sections:['Поручения']}},
      rows:['a','b'].map(key=>({id:key,text:key==='a'?original:quote,speaker:'Анна',start:2,end:6,sources:[key],anchor:key})),
      protocol:{status:'draft',fields:{'Поручения':task.text}},protocol_actions:[task],
    }}))
    await page.goto(origin+`/app/conversations/${id}`)
    await expect(page.locator('html')).toHaveAttribute('data-workspace',theme)
    const source = page.getByRole('button',{name:'Источник Поручения, 0:02'})
    await source.focus()
    await page.keyboard.press('Enter')
    const row = page.locator('.transcript-line').filter({hasText:original})
    await expect(row.locator('.t-time')).toBeFocused()
    await expect(row).toHaveClass(/current/)
    await expect(row).toBeInViewport()
    if (process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS === '1') {
      await page.screenshot({path:info.outputPath(`source-${width}.png`),animations:'disabled'})
    }
  })

  test(`кабинет ${width}px: запись, архив, источник протокола и управление сессиями`, async ({page}, info) => {
    await page.setViewportSize({width, height:width < 700 ? 844 : 980})
    await page.emulateMedia({reducedMotion:'reduce'})
    const calls = await fixture(page)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    const inspect = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS === '1') {
        await page.screenshot({path:info.outputPath(`${name}.png`), animations:'disabled'})
      }
    }
    await page.goto(origin+'/app')
    await expect(page.getByText('Записей за последние 30 дней: 125', {exact:false})).toBeVisible()
    expect(calls.filter(s => s === '/v2/stats/conversations')).toHaveLength(1)
    await expect(page.getByRole('link',{name:'Открытие выставки',exact:true})).toBeVisible()
    expect(calls.filter(s => s === '/v2/conversations')).toHaveLength(1)
    await expect(page.getByText('27 ч 22 мин аудио')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Доброе утро, Алексей'})).toBeVisible()
    const morning = page.getByRole('region',{name:'Утренняя сводка'})
    await expect(morning.getByRole('link',{name:/10:30 Презентация выставки/})).toHaveAttribute('href','/app/day?calendar=1&event=event1')
    await expect(page.getByText('Презентация выставки',{exact:true})).toHaveCount(1)
    await expect(morning.getByRole('link',{name:/Пришлю список гостей/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=93`)
    await expect(morning.getByText('Передать материалы в печать')).toHaveCount(0)
    await expect(page.getByRole('link',{name:/Вчера · 4 разговора · 2 решения/})).toHaveAttribute('href','/app/day?date=2026-03-09&view=digest')
    await expect(page.getByRole('link',{name:/Сегодня Согласовать макеты афиши/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=42`)
    await inspect('home')
    await morning.getByText('К встрече · 3').click()
    const brief=morning.locator('.meeting-brief')
    await expect(brief.getByRole('link',{name:/Возможное изменение/})).toHaveAttribute('href',`/app/conversations/${id}?tab=transcript&t=48`)
    await expect(brief.getByRole('link',{name:/Ранее/})).toHaveAttribute('href','/app/conversations/design?tab=transcript&t=64')
    await expect(brief.getByText('Задача · Анна · до 12.03.2026')).toBeVisible()
    if(process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS==='1')await brief.screenshot({path:info.outputPath('preparation.png'),animations:'disabled'})
    await morning.getByText('К встрече · 3').click()
    await page.getByRole('button',{name:'В избранное: План команды'}).click()
    await expect(page.getByRole('button',{name:'Убрать из избранного: План команды'})).toBeVisible()
    expect(calls).toContain(`/v2/conversations/${id}/bookmark`)
    const transfer = await page.evaluateHandle(() => {
      const d = new DataTransfer()
      d.items.add(new File(['fixture'], 'Встреча.wav', {type:'audio/wav'}))
      return d
    })
    await page.dispatchEvent('body','dragenter',{dataTransfer:transfer})
    await expect(page.getByText('Добавьте аудио или видео')).toBeVisible()
    await page.dispatchEvent('body','drop',{dataTransfer:transfer})
    await expect(page.getByRole('button',{name:'Расшифровать',exact:true})).toBeEnabled()
    await expect(page.getByLabel('Шаблон протокола')).toHaveValue('0')
    await inspect('upload')
    await page.goto(origin+'/app/conversations')
    await page.getByRole('link',{name:record.title}).click()
    const sheet = page.getByRole('article',{name:'Протокол OpenLife'})
    await expect(sheet).toContainText(quote)
    await expect(page.locator('audio')).toHaveAttribute('src',`/api/v2/meetings/${id}/audio`)
    expect(calls.some(s => s.endsWith('/audio'))).toBe(false)
    await inspect('protocol')
    const tools = page.getByRole('button', {name:'Форматы и действия'})
    await expect(page.getByRole('button',{name:'Удалить протокол',exact:true})).toBeHidden()
    await tools.click()
    await expect(page.getByRole('button',{name:'Удалить протокол',exact:true})).toBeVisible()
    await page.getByLabel('Что скачать').selectOption('transcript')
    await expect(page.getByLabel('Формат экспорта')).toHaveValue('txt')
    await tools.click()
    await expect(sheet.locator('.protocol-excerpt')).toContainText(quote)
    await sheet.getByRole('button',{name:'Источник Краткое содержание, 0:02'}).click()
    await expect(page.getByRole('button',{name:'Слушать с 0:02'})).toBeFocused()
    await expect(page.getByRole('tabpanel',{name:'Расшифровка'})).toContainText(quote)
    await expect.poll(() => page.locator('audio').evaluate(el => el.currentTime)).toBeGreaterThan(2)
    await page.getByRole('tab',{name:'Протокол',exact:true}).click()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab',{name:'Расшифровка'})).toBeFocused()
    await expect(page.getByRole('tabpanel',{name:'Расшифровка'})).toContainText(quote)
    if (process.env.OPENLIFE_SYNTHETIC_SCREENSHOTS === '1') {
      await page.locator('audio').evaluate(el => el.pause())
      await page.getByRole('tab',{name:'Расшифровка'}).blur()
      await page.evaluate(() => window.scrollTo({top:0, behavior:'instant'}))
    }
    await inspect('transcript')
    await page.goto(origin+'/app/tasks')
    await expect(page.getByLabel('Статус: Отправить афишу в печать')).toHaveValue('in_progress')
    await inspect('tasks')
    await page.goto(origin+'/app/settings')
    if (width <= 700) {
      await expect(page.getByRole('navigation',{name:'Категории настроек'}).getByRole('button')).toHaveCount(6)
      await page.getByRole('button',{name:'Аккаунт',exact:true}).click()
      await expect(page).toHaveURL(/settings\?section=account$/)
    }
    await expect(page.getByRole('heading',{name:'Устройства'})).toBeVisible()
    expect(calls).not.toContain('/v1/auth/sessions')
    await inspect('settings')
    if (width <= 700) await page.getByRole('button',{name:'Настройки',exact:true}).click()
    await page.getByRole('button',{name:'Безопасность'}).click()
    await expect(page.getByText('Второй вход')).toBeVisible()
    await page.getByRole('button',{name:'Закрыть все сессии, кроме этой'}).click()
    await expect(page.getByText('Второй вход')).toHaveCount(0)
    await expect(page.getByText('Тестовый браузер')).toBeVisible()
    expect(calls).not.toContain('/v1/auth/logout')
    expect(errors).toEqual([])
  })
}
