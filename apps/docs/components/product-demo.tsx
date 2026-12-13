'use client'

import { useEffect, useRef, useState } from 'react'

export function ProductDemo() {
  const video = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const player = video.current!
    const phone = window.matchMedia('(width < 48rem)')
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    let manuallyPaused = false

    function syncPlayback() {
      if (!visible || reduced.matches) {
        player.pause()
      } else if (player.muted && !manuallyPaused) {
        // If autoplay is blocked, native controls still allow manual playback.
        void player.play().catch(() => {})
      }
    }

    function selectCut() {
      const file = phone.matches ? '/parade-phone-fleet' : '/parade-fleet'
      // A source swap can cancel a queued pause event. Capture the user's
      // choice before replacing a playing or paused video.
      if (visible && player.readyState >= 2) manuallyPaused = player.paused
      const position = player.currentTime
      setFailed(false)
      player.poster = file + '.webp'
      player.src = file + '.mp4'
      if (position > 0) player.currentTime = position
      syncPlayback()
    }

    function rememberPause() {
      // Pauses from scrolling away should resume when the video returns.
      if (visible && player.readyState > 0) manuallyPaused = true
    }

    function rememberPlay() {
      manuallyPaused = false
    }

    function syncLoop() {
      // Only the silent preview repeats.
      player.loop = player.muted
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.35
      syncPlayback()
    }, { threshold: 0.35 })

    player.addEventListener('pause', rememberPause)
    player.addEventListener('play', rememberPlay)
    player.addEventListener('volumechange', syncLoop)
    selectCut()
    observer.observe(player)
    phone.addEventListener('change', selectCut)
    reduced.addEventListener('change', syncPlayback)
    return () => {
      observer.disconnect()
      phone.removeEventListener('change', selectCut)
      reduced.removeEventListener('change', syncPlayback)
      player.removeEventListener('pause', rememberPause)
      player.removeEventListener('play', rememberPlay)
      player.removeEventListener('volumechange', syncLoop)
      player.pause()
    }
  }, [])

  return (
    <figure className="mx-auto mt-6 w-full max-w-md md:max-w-none min-[72rem]:mt-0">
      <video
        ref={video}
        className="block rounded-xl aspect-[419/696] w-full md:aspect-[91/62]"
        aria-label="Introducing Parade. Claude and Codex fix a double booking on paired machines. Claude reviews the combined diff on a Mac and the developer approves it from a phone."
        preload="none"
        muted
        playsInline
        controls
        loop
        onError={() => setFailed(true)}
      >
        <track kind="captions" src="/parade-fleet.vtt" srcLang="en" label="English" />
      </video>
      {failed && <p role="status">Video unavailable</p>}
    </figure>
  )
}
