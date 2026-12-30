// The two processes run the actual bundled frontends against the same origin.
// Only microphone input, the recording clock and (on CI) the OS key provider are synthetic.
window.__OPENLIFE_DESKTOP__=true
localStorage.setItem('openlife.session',JSON.stringify(session))
const originalFetch=window.fetch.bind(window)
window.fetch=(url,options)=>{
    if(mockKey && String(url).endsWith('/desktop/protection/draft')){
        return Promise.resolve(new Response(JSON.stringify({protected:true,key:btoa('x'.repeat(32))})))
    }
    return originalFetch(url,options)
}
const wave=new Uint8Array(44+3*32000)
wave.set(new TextEncoder().encode('RIFF    WAVEfmt '))
wave.set(new TextEncoder().encode('data'),36)
const view=new DataView(wave.buffer)
for(const [at,n] of [[4,wave.length-8],[16,16],[24,16000],[28,32000],[40,wave.length-44]])view.setUint32(at,n,true)
for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(at,n,true)
for(let i=0;i<48000;i++)view.setInt16(44+2*i,Math.round(5000*Math.sin(i*.11)),true)
let input,preview
Object.defineProperty(navigator,'mediaDevices',{value:{
    getUserMedia:async()=>({getTracks:()=>[]}),enumerateDevices:async()=>[]
}})
window.MediaRecorder=class {
    static isTypeSupported(){return false}
    constructor(){this.mimeType='audio/wav'}
    start(){input=this;this.state='recording';this.now=Date.now();Date.now=()=>this.now}
    pause(){this.state='paused'}
    resume(){this.state='recording'}
    emit(bytes){this.ondataavailable({target:this,data:new Blob([bytes],{type:this.mimeType})})}
}
const create=URL.createObjectURL.bind(URL)
URL.createObjectURL=blob=>{
    if(blob.type==='audio/wav')preview=blob
    return create(blob)
}
let phase='initialization'
const stage=name=>{phase=name;document.title='Draft probe: '+name}
// Only report fixed stage names and failure categories, never exception contents.
const timeout=Symbol('timeout')
const invalid=Symbol('invalid')
function check(condition){if(!condition)throw invalid}
const wait=async (read,attempts=200)=>{
    for(let i=0;i<attempts;i++){
        const found=await read()
        if(found)return found
        await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw timeout
}
const button=name=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===name&&!b.disabled)
const rows=()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('openlife',1)
    req.onsuccess=()=>{
        const db=req.result
        const tx=db.transaction('pending-recordings')
        const all=tx.objectStore('pending-recordings').getAll()
        tx.oncomplete=()=>{db.close();resolve(all.result)}
        tx.onabort=reject
    }
    req.onerror=reject
})
async function probe(){
    if(write){
        stage('start')
        ;(await wait(()=>button('Начать запись'))).click()
        stage('recorder ready')
        await wait(()=>input && button('Отметить момент'))
        for(let i=0;i<3;i++){
            if(i===1){
                stage('pause')
                document.querySelector('button[aria-label="Пауза"]').click()
                const resume=await wait(()=>document.querySelector('button[aria-label="Продолжить"]'))
                check(input.state==='paused')
                input.now+=5000
                stage('resume')
                resume.click()
                await wait(()=>input.state==='recording' && button('Отметить момент'))
            }
            stage('mark '+(i+1))
            button('Отметить момент').click()
            input.emit(wave.slice(i?44+32000*i:0,44+32000*(i+1)))
            input.now+=1000
            await wait(()=>document.querySelectorAll('.mark-row').length===i+1)
        }
        stage('committed chunks')
        const stored=await wait(async()=>{const r=await rows();return r.length===4 && r})
        stage('chunk format')
        check(protectedDraft?stored.every(v=>v.version===1 && v.data instanceof ArrayBuffer):
            stored.slice(1).every(v=>v instanceof Blob))
        // Exit without calling stop() or flushing a final MediaRecorder event.
    }else{
        stage('restore')
        await wait(()=>document.querySelector('.rec-review-marks button'),mockKey?200:1500)
        const times=[...document.querySelectorAll('.rec-review-marks time')].map(t=>t.textContent)
        check(times.join()==='0:00,0:01,0:02' && document.body.textContent.includes('Запись прервалась'))
        stage('bytes')
        const bytes=new Uint8Array(await preview.arrayBuffer())
        check(bytes.length===wave.length && bytes.every((v,i)=>v===wave[i]))
        stage('media ready')
        const player=document.querySelector('audio[controls]')
        player.muted=true
        await wait(()=>player.readyState>=2)
        stage('seek')
        document.querySelectorAll('.rec-review-marks button')[1].click()
        await wait(()=>!player.seeking && Math.abs(player.currentTime-1)<=.05)
        stage('playback')
        let failed=false
        player.play().catch(()=>{failed=true})
        await wait(()=>{
            check(!failed && !player.error)
            return player.currentTime>1.05
        })
        player.pause()
        stage('defer')
        button('Оставить на потом').click()
        ;(await wait(()=>document.querySelector('.local-drafts button:enabled'))).click()
        await wait(()=>document.querySelectorAll('.rec-review-marks button').length===3)
    }
    stage('OK')
}
window.addEventListener('DOMContentLoaded',()=>probe().catch(error=>{
    const reason=error===timeout?'timeout':error===invalid?'assertion':'exception'
    stage(`failed: ${phase} (${reason})`)
}),{once:true})
