'use client'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Input } from '@keystoneui/react/input'
import { useEffect, useState } from 'react'
import { FileText, Folder, ArrowLeft, RefreshCw } from 'lucide-react'
import { read } from '@/lib/client'
import { Button } from './parade/button'
type Source = { id: string; name: string }
type Entry = { name: string; folder: boolean }
type Listing = { sha: string; entries?: Entry[]; text?: string; hidden?: boolean }

function useFile<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let stale = false
    if (url)
      read<T>(url).then(
        (data) => {
          if (!stale) setResult({ url, data })
        },
        (e) => {
          if (!stale) setResult({ url, error: e.message })
        },
      )
    return () => {
      stale = true
    }
  }, [url, retry])
  return {
    ...(result?.url === url ? result : {}),
    refresh: () => {
      setResult(undefined)
      setRetry((v) => v + 1)
    },
  }
}

export function Repository({ channel, children }: { channel: string; children: React.ReactNode }) {
  const url = '/api/repository?channel=' + encodeURIComponent(channel)
  const { data, error, refresh } = useFile<{ sources: Source[] }>(url)
  const [choice, choose] = useState('')
  const source = choice || data?.sources[0]?.id
  if (!data?.sources.length && !error) return <>{children}</>
  return (
    <>
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs">
        {error ? (
          <>
            <span role="alert">{error}</span>
            <Button variant="ghost" size="sm" onClick={refresh}>
              Retry
            </Button>
          </>
        ) : (
          <NativeSelect
            aria-label="File source"
            className="min-w-0 max-w-full [&_select]:truncate"
            value={source}
            onChange={(e) => choose(e.target.value)}
          >
            {data?.sources.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="attachments">Channel attachments</NativeSelectOption>
          </NativeSelect>
        )}
      </div>
      {source && source !== 'attachments' ? <Tree key={source} url={url + '&source=' + encodeURIComponent(source)} /> : children}
    </>
  )
}

function Tree({ url }: { url: string }) {
  const [path, setPath] = useState('')
  const [file, setFile] = useState(false)
  const [sha, setSha] = useState('')
  const [filter, setFilter] = useState('')
  const { data, error, refresh } = useFile<Listing>(
    url + '&path=' + encodeURIComponent(path) + (file ? '&file=1' : '') + (sha && path ? '&sha=' + sha : ''),
  )
  const entries = data?.entries?.filter(e => e.name.toLowerCase().includes(filter.toLowerCase()))
  const reset = () => {
    setPath('')
    setFile(false)
    setFilter('')
    setSha('')
    refresh()
  }
  return (
    <section aria-label="Repository files" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs">
        {path && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Up one folder"
            onClick={() => {
              setFile(false)
              setFilter('')
              setPath(path.split('/').slice(0, -1).join('/'))
            }}
          >
            <ArrowLeft />
          </Button>
        )}
        <span className="min-w-0 flex-1 truncate font-mono" title={path}>
          {path || 'Repository'}
        </span>
        <code className="text-muted-foreground">{data?.sha.slice(0, 8)}</code>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh files" onClick={reset}>
          <RefreshCw />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2 text-sm">
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Reading files…</p>
        ) : file ? (
          <>
            {data.hidden && <p className="text-warn">Sensitive values hidden</p>}
            <pre className="p-2 font-mono text-xs leading-5">{data.text || 'Empty file'}</pre>
          </>
        ) : (
          <>
            <Input
              type="search"
              aria-label="Filter files"
              placeholder="Filter this folder…"
              className="mb-2 w-full min-w-0"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            {entries?.length === 0 && <p role="status" className="p-2 text-sm text-muted-foreground">{filter ? 'No matching files or folders.' : 'No files to show.'}</p>}
            {entries?.map((e) => (
                <button
                  key={e.name}
                  title={e.name} className="picker-row"
                  onClick={() => {
                    setSha(data.sha)
                    setFilter('')
                    setPath(path ? path + '/' + e.name : e.name)
                    setFile(!e.folder)
                  }}
                >
                  {e.folder ? <Folder size={16} className="shrink-0" /> : <FileText size={16} className="shrink-0" />}
                  <span className="truncate">{e.name}</span>
                </button>
              ))}
            <p className="p-2 text-xs text-muted-foreground">Read only · committed files · private paths excluded</p>
          </>
        )}
      </div>
    </section>
  )
}

export function HtmlPreview({ job, task, path, tip, channel }: { job: string; task: number; path: string; tip: string; channel: string }) {
  const [reload,refresh]=useState(0)
  const src='/api/files/preview?'+new URLSearchParams({channel,source:job+'-'+task,path,sha:tip,file:'1'})
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2 p-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate">
          {path} · {tip.slice(0, 8)} · Standalone HTML
        </span>
        <Button aria-label="Reload preview" variant="ghost" size="icon-sm" onClick={()=>refresh(n=>n+1)}>
          <RefreshCw />
        </Button>
      </div>
      <iframe key={reload} className="min-h-0 w-full flex-1 rounded-md border bg-white" sandbox="allow-scripts"
        referrerPolicy="no-referrer" title="Task preview" src={src} />
    </section>
  )
}
