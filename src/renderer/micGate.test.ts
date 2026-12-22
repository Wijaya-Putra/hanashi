import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMicGate } from './micGate'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('the microphone is off while a sound plays and a short moment after it', () => {
  const gate = createMicGate(300)
  const track = { enabled: true }
  gate.attach(track)
  const ended = gate.sound()
  expect(track.enabled).toBe(false)
  ended()
  vi.advanceTimersByTime(299)
  expect(track.enabled).toBe(false)
  vi.advanceTimersByTime(1)
  expect(track.enabled).toBe(true)
})

test('it stays off until the last sound in line has ended', () => {
  const gate = createMicGate(300)
  const track = { enabled: true }
  gate.attach(track)
  const first = gate.sound()
  const second = gate.sound()
  first()
  vi.advanceTimersByTime(1000)
  expect(track.enabled).toBe(false)
  second()
  vi.advanceTimersByTime(300)
  expect(track.enabled).toBe(true)
})

test('a new sound in the short moment keeps it off', () => {
  const gate = createMicGate(300)
  const track = { enabled: true }
  gate.attach(track)
  gate.sound()()
  vi.advanceTimersByTime(200)
  const ended = gate.sound()
  vi.advanceTimersByTime(1000)
  expect(track.enabled).toBe(false)
  ended()
  vi.advanceTimersByTime(300)
  expect(track.enabled).toBe(true)
})

test('a microphone opened while a sound plays starts off', () => {
  const gate = createMicGate(300)
  const ended = gate.sound()
  const track = { enabled: true }
  gate.attach(track)
  expect(track.enabled).toBe(false)
  ended()
  vi.advanceTimersByTime(300)
  expect(track.enabled).toBe(true)
})

test('mute turns the microphone off at once, and it stays off when a sound ends', () => {
  const gate = createMicGate(300)
  const track = { enabled: true }
  gate.attach(track)
  gate.mute(true)
  expect(track.enabled).toBe(false)
  gate.sound()()
  vi.advanceTimersByTime(300)
  expect(track.enabled).toBe(false)
  gate.mute(false)
  expect(track.enabled).toBe(true)
})

test('unmute while a sound plays waits for the end of the sound', () => {
  const gate = createMicGate(300)
  const track = { enabled: true }
  gate.attach(track)
  const ended = gate.sound()
  gate.mute(true)
  gate.mute(false)
  expect(track.enabled).toBe(false)
  ended()
  vi.advanceTimersByTime(300)
  expect(track.enabled).toBe(true)
})

test('a microphone that opens while muted starts off', () => {
  const gate = createMicGate(300)
  gate.mute(true)
  const track = { enabled: true }
  gate.attach(track)
  expect(track.enabled).toBe(false)
})

test('it tells when the first sound starts and when the last one ends', () => {
  const playing: boolean[] = []
  const gate = createMicGate(300, (p) => playing.push(p))
  const first = gate.sound()
  const second = gate.sound()
  first()
  second()
  expect(playing).toEqual([true, false])
})
