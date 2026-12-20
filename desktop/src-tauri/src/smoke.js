// Only injected into an ephemeral profile with a fresh registration screen.
if (location.pathname === '/register' && document.querySelector('[name=username]') && !window.probing) {
    window.probing = true
    fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({username:'demo',password:crypto.randomUUID()})
    }).then(response => response.json()).then(async ({access_token}) => {
        if (!access_token) return
        const profile = await fetch('/api/v1/settings/profile', {
            headers: {Authorization:`Bearer ${access_token}`}
        }).then(response => response.json())
        await new Promise((resolve,reject) => {
            const request = indexedDB.open('openlife',1)
            request.onupgradeneeded = () => request.result.createObjectStore('pending-recordings')
            request.onerror = () => reject(request.error)
            request.onsuccess = () => {
                const db = request.result
                const tx = db.transaction('pending-recordings','readwrite')
                const store = tx.objectStore('pending-recordings')
                const key = `${profile.id}.1700000000000.probe`
                store.put(new TextEncoder().encode('probe'),[key,0])
                store.put({count:1,size:5,type:'audio/webm',marks:[{at:0,label:'Проверка'}]},key)
                tx.oncomplete = () => {db.close();resolve()}
                tx.onabort = () => reject(tx.error)
            }
        })
        localStorage.setItem('openlife.session',JSON.stringify({token:access_token}))
        location.replace('/app/record')
    }).catch(error => {document.title = `OpenLife probe: draft setup ${error?.name || 'failed'}`})
} else if (location.pathname === '/app/record') {
    const mini = document.querySelector('.ol-mini')
    const openMini = document.querySelector('button[aria-label="Mini OpenLife"]')
    const remove = mini?.querySelector('.mini-controls > button:not(.solid)')
    if (!window.probing && openMini && document.querySelector('.rec-review-marks button')) {
        window.probing = 'review'
        document.title = 'OpenLife probe: opening Mini'
        openMini.click()
    } else if (window.probing === 'review' && remove && mini.querySelector('.mini-marks time')?.textContent === '0:00' && innerHeight < 520 &&
        Math.abs(mini.offsetHeight - innerHeight) <= 1 && mini.offsetWidth === innerWidth) {
        window.probing = 'deferred'
        document.title = `OpenLife probe: keeping draft in Mini ${innerWidth}x${innerHeight}`
        mini.querySelector('.keep-draft').click()
    } else if (window.probing === 'deferred' && mini?.querySelector('.local-drafts button:enabled')) {
        window.probing = 'reopening'
        mini.querySelector('.local-drafts button').click()
    } else if (window.probing === 'reopening' && remove && mini.querySelector('.mini-marks span')?.textContent === 'Проверка') {
        window.probing = 'deleting'
        document.title = `OpenLife probe: deleting draft in Mini ${innerWidth}x${innerHeight}`
        remove.click()
    } else if (window.probing === 'review' && mini) {
        document.title = `OpenLife probe: ${mini.dataset.state} ${mini.offsetWidth}x${mini.offsetHeight} in ${innerWidth}x${innerHeight}`
    } else if (window.probing === 'deleting' && document.querySelector('.discard-recording[open]')) {
        window.probing = 'discarded'
        mini.querySelector('.discard-recording .solid').click()
    } else if (mini?.dataset.state === 'idle' && window.probing === 'discarded') {
        document.title = 'OpenLife probe: closing'
        window.probing = 'closing'
        mini.querySelector('.mini-expand').click()
    } else if (!mini && window.probing === 'closing') {
        document.title = 'OpenLife probe: menu'
        window.probing = 'menu'
        ;(async () => {
            const enabled = await window.__TAURI_INTERNALS__.invoke('background',{action:'status'})
            if (typeof enabled !== 'boolean') throw Error('Autostart status unavailable')
            for (const action of ['recording','paused','review','idle']) {
                await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action,seconds:3661})
                if (action === 'recording') {
                    await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action:'hide'})
                }
                if (action === 'paused') {
                    await window.__TAURI_INTERNALS__.invoke('desktop_mode',{action:'main'})
                }
            }
            window.probing = 'locking'
            document.title = 'OpenLife probe: locking'
            document.querySelector('button[aria-label="Заблокировать OpenLife"]').click()
        })()
    } else if (window.probing === 'locking' && document.querySelector('.desktop-lock input[type=password]')) {
        document.title = 'OpenLife probe: locked'
        window.probing = 'locked'
        window.dispatchEvent(new CustomEvent('openlife:desktop',{detail:'mini'}))
    } else if (window.probing === 'locked' && !mini && !document.querySelector('.app-shell') &&
        document.querySelector('[data-desktop-mode="mini"] .desktop-lock input[type=password]')) {
        document.title = 'OpenLife IPC OK'
    } else if (!window.probing) {
        document.title = window.__TAURI_INTERNALS__ ? 'OpenLife probe: loading' : 'OpenLife probe: no bridge'
    }
}
