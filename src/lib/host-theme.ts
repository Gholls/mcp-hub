import { useEffect, useState } from 'react'

export type UiTheme = 'light' | 'dark'

function readTheme(): UiTheme {
  const el = document.documentElement
  return (el.dataset.hostTheme ?? el.dataset.theme) === 'light' ? 'light' : 'dark'
}

export function useDocumentTheme(): UiTheme {
  const [theme, setTheme] = useState<UiTheme>(readTheme)
  useEffect(() => {
    const el = document.documentElement
    const observer = new MutationObserver(() => setTheme(readTheme()))
    observer.observe(el, { attributes: true, attributeFilter: ['data-theme', 'data-host-theme'] })
    return () => observer.disconnect()
  }, [])
  return theme
}
