import {useEffect, useState} from 'react'
import {RefreshCw} from 'lucide-react'
import {fmtBytes, v2} from '../../api'

const endpoint = '/desktop/updates'
const messages = {
    idle: '',
    checking: 'Проверяем GitHub Releases…',
    current: 'Новых стабильных версий для этого компьютера нет',
    available: 'Доступна новая версия',
    downloading: 'Скачиваем обновление',
    ready: 'Обновление проверено и установится при выходе из OpenLife',
    error: 'Не удалось получить обновление с GitHub',
    rate_limited: 'GitHub временно ограничил число запросов',
    invalid: 'Не удалось подтвердить подлинность обновления · Установка отменена',
    space: 'Освободите место на диске и повторите загрузку',
    install_failed: 'Не удалось установить обновление · Попробуйте обновить приложение вручную',
}
type Status = {
    state: keyof typeof messages
    current: string
    latest?: string
    retry_at?: number
    automatic: boolean
    can_install: boolean
    manual_only?: boolean
    installer?: string
    received: number
    size: number
}

export function DesktopUpdates({token}:{token:string}) {
    const [info, setInfo] = useState<Status>()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState(false)
    const [downloadError, setDownloadError] = useState(false)
    const running = info?.state === 'checking' || info?.state === 'downloading'
    const manualRelease = info?.state === 'available' && info.manual_only
    const limited = info?.state === 'rate_limited'
    const retryAt = limited && info.retry_at ? info.retry_at * 1000 : 0
    const waiting = retryAt > Date.now()
    useEffect(() => {
        if (pending) return
        const c = new AbortController()
        let timer: number
        async function refresh() {
            try {
                const data = await v2<Status>(token, endpoint, {signal:c.signal})
                if (c.signal.aborted) return
                setInfo(data)
                setError(false)
                const delay = ['checking','downloading'].includes(data.state) ? 1000 : 30000
                const remaining = (data.retry_at ?? 0) * 1000 - Date.now()
                timer = window.setTimeout(refresh, remaining > 0 ? Math.min(delay, remaining + 100) : delay)
            } catch {
                if (c.signal.aborted) return
                setError(true)
                timer = window.setTimeout(refresh, 3000)
            }
        }
        void refresh()
        return () => { c.abort(); window.clearTimeout(timer) }
    }, [token, pending])

    async function act(action: string) {
        let url = `${endpoint}/${action}`
        if (action === 'download' || action === 'installer') {
            if (error || !info?.latest) return
            url += `?${new URLSearchParams({tag:info.latest, size:String(info.size)})}`
        }
        setDownloadError(false)
        setPending(true)
        try {
            setInfo(await v2<Status>(token, url, {method:'POST'}))
            setError(false)
        } catch {
            if (action === 'installer') setDownloadError(true)
            else setError(true)
        } finally {
            setPending(false)
        }
    }

    return <section className="setting desktop-updates">
        <h3><RefreshCw size={17}/>Обновления OpenLife</h3>
        {info && <>
            <p className="muted">Версия {info.current} · {info.automatic
                ? (info.can_install?'Автообновления включены':'Автопроверка включена'):'Проверка вручную'}</p>
            <p className="muted">{info.can_install
                ? 'При включении OpenLife раз в сутки проверяет GitHub и скачивает подписанные обновления. Установка начнётся после выхода из приложения'
                : <>Можно проверять новые версии на GitHub раз в сутки.
                    {info.state !== 'invalid' && ' В этой сборке обновления устанавливаются вручную'}</>}</p>
            <div className="line-actions">
                <button disabled={pending} onClick={()=>void act(info.automatic?'disable':'enable')}>
                    {info.automatic?'Отключить':'Включить'} {info.can_install?'автообновления':'автопроверку'}
                </button>
                {!running && info.state !== 'ready' &&
                    <button disabled={pending || waiting} onClick={()=>void act('check')}>Проверить сейчас</button>}
            </div>
            {info.state !== 'idle' && <p role="status">{info.latest && `${info.latest} · `}{manualRelease
                ? 'У обновления нет цифровой подписи. Установить эту версию можно только вручную'
                : messages[info.state]}
                {limited && (waiting
                    ? ` · Повторите проверку после ${new Date(retryAt).toLocaleTimeString('ru-RU')}`
                    : ' · Можно повторить проверку')}</p>}
            {info.state === 'downloading' && <progress aria-label="Загрузка обновления" value={info.received} max={info.size}/>}
            {info.state === 'available' && (!info.can_install || manualRelease) && info.installer && <>
                <p className="muted" style={{overflowWrap:'anywhere'}}>{info.installer} · {fmtBytes(info.size)}</p>
                <p className="muted">Скачайте файл через браузер. Сверьте SHA-256 на странице выпуска, сохраните резервную копию и завершите OpenLife перед установкой</p>
                <div className="line-actions">
                    <button disabled={pending || error} onClick={()=>void act('installer')}>Скачать через браузер</button>
                </div>
                {downloadError && <p role="alert">Не удалось открыть загрузку. Проверьте версию снова или откройте выпуск на GitHub</p>}
            </>}
            {info.state !== 'invalid' && (info.latest || running || limited) && <div className="line-actions">
                {info.state === 'available' && info.can_install && !manualRelease &&
                    <button disabled={pending || error} onClick={()=>void act('download')}>Скачать и установить при выходе · {fmtBytes(info.size)}</button>}
                {(info.latest || limited) && !running && <button disabled={pending} onClick={()=>void act('release')}>Открыть на GitHub</button>}
                {(running || info.state === 'ready') && <button disabled={pending} onClick={()=>void act('cancel')}>Отменить</button>}
            </div>}
        </>}
        {error && <p role="alert">Не удалось получить состояние обновлений</p>}
    </section>
}
