import { useCallback, useEffect, useRef, useState } from 'react'

const TONES = {
  write: [660, 880],
  branch: [480, 560],
  call: [430, 650],
  return: [650, 430],
  end: [520, 660, 785],
  error: [290, 220],
}

export function useTraceAudio() {
  const [effects, setEffects] = useState(false)
  const [narration, setNarration] = useState(false)
  const [notice, setNotice] = useState('')
  const [voice, setVoice] = useState(null)
  const context = useRef(null)
  const lastCue = useRef(-Infinity)
  const oscillators = useRef(new Set())
  const synthesis = typeof window !== 'undefined' ? window.speechSynthesis : null

  useEffect(() => {
    if (!synthesis) return undefined
    const update = () => {
      const local = synthesis.getVoices().filter((entry) => entry.localService)
      setVoice(local.find((entry) => entry.lang.toLowerCase().startsWith('en') && entry.default)
        ?? local.find((entry) => entry.lang.toLowerCase().startsWith('en')) ?? null)
    }
    update()
    synthesis.addEventListener('voiceschanged', update)
    return () => synthesis.removeEventListener('voiceschanged', update)
  }, [synthesis])

  function toggleEffects(enabled) {
    setNotice('')
    if (!enabled) {
      setEffects(false)
      for (const oscillator of oscillators.current) oscillator.stop()
      oscillators.current.clear()
      return
    }
    try {
      const Constructor = window.AudioContext ?? window.webkitAudioContext
      if (!Constructor) throw new Error('No audio context')
      context.current ??= new Constructor()
      setEffects(true)
      context.current.resume().catch(() => {
        setEffects(false)
        setNotice('Sound effects are unavailable in this browser.')
      })
    } catch {
      setEffects(false)
      setNotice('Sound effects are unavailable in this browser.')
    }
  }

  const cue = useCallback((kind) => {
    const audio = context.current
    const tones = TONES[kind]
    if (!effects || !tones || audio?.state !== 'running' || audio.currentTime - lastCue.current < 0.16) return
    lastCue.current = audio.currentTime
    tones.forEach((frequency, index) => {
      const start = audio.currentTime + index * 0.045
      const oscillator = audio.createOscillator()
      const gain = audio.createGain()
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.07, start + 0.009)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.092)
      oscillator.connect(gain).connect(audio.destination)
      oscillator.start(start)
      oscillator.stop(start + 0.1)
      oscillators.current.add(oscillator)
      oscillator.onended = () => { oscillators.current.delete(oscillator); oscillator.disconnect(); gain.disconnect() }
    })
  }, [effects])

  function toggleNarration(enabled) {
    setNotice('')
    setNarration(enabled)
  }

  const speak = useCallback((text, complete) => {
    if (!narration) { complete(); return undefined }
    if (!synthesis || !voice || typeof SpeechSynthesisUtterance === 'undefined') {
      setNotice('Narration needs an on-device English voice. Visual playback is available.')
      setNarration(false)
      complete()
      return undefined
    }
    let active = true
    const speech = new SpeechSynthesisUtterance(text.slice(0, 360))
    speech.voice = voice
    speech.lang = voice.lang
    const finish = (failed) => {
      if (!active) return
      active = false
      clearTimeout(watchdog)
      if (failed) {
        synthesis.cancel()
        setNotice('Narration stopped. Playback will continue without speech.')
        setNarration(false)
      }
      complete()
    }
    const watchdog = setTimeout(() => finish(true), 20000)
    speech.onend = () => finish(false)
    speech.onerror = () => finish(true)
    try { synthesis.speak(speech) } catch { finish(true) }
    return () => {
      if (!active) return
      active = false
      clearTimeout(watchdog)
      synthesis.cancel()
    }
  }, [narration, synthesis, voice])

  useEffect(() => () => { context.current?.close().catch(() => {}) }, [])
  return { effects, toggleEffects, narration, toggleNarration, notice, canNarrate: Boolean(voice), cue, speak }
}

export function cueForStep(step) {
  if (!step) return null
  if (['call', 'return', 'end', 'error'].includes(step.event)) return step.event
  if (step.event === 'cond' || step.kind === 'branch') return 'branch'
  if (step.kind === 'write' || step.kind === 'output' || step.changed.length) return 'write'
  return null
}
