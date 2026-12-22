import type { Avatar, AvatarImages, AvatarSlot, Model } from '../../main/avatar'
import type { Line, SessionState } from '../../main/engine'
import type { Fact, PartnerFact } from '../../main/fact'
import type { Mood } from '../../main/mood'
import type { ServiceStatus } from '../../main/services'
import type { Settings } from '../../main/settings'

export type { Settings }
export type Save = (changes: Partial<Settings>) => void

// All IPC calls of the window (src/preload/index.ts): first the Settings screen, then Talk and Memory.
export const api = (window as unknown as {
  hanashi: {
    settings(): Promise<Settings>
    saveSettings(changes: Partial<Settings>): Promise<void>
    setAvatarImage(slot: AvatarSlot, bytes?: Uint8Array): Promise<AvatarImages> // no bytes: remove it; returns all images
    live2d(): Promise<{ core: boolean; model?: Model }> // no model: none chosen, or its files are gone
    importCore(): Promise<void> // asks for the file
    importModel(): Promise<Pick<Settings, 'avatarModel' | 'avatarMotions'> | undefined> // asks for the folder; undefined: cancelled
    voices(): Promise<string[]> // rejects when AivisSpeech is down
    previewVoice(name: string): Promise<Uint8Array>
    models(): Promise<string[]> // rejects when Ollama is down
    whisperStatus(): Promise<ServiceStatus>
    openDataFolder(): Promise<void>

    start(): Promise<void>
    end(): Promise<void>
    session(): Promise<SessionState>
    onSession(cb: (state: SessionState) => void): void
    onStopAudio(cb: () => void): void
    onWriting(cb: (on: boolean) => void): void
    say(t: string): Promise<void>
    hear(samples: Float32Array): Promise<void>
    ready(): Promise<void>
    mute(on: boolean): Promise<void>
    cancelSilence(): Promise<void>
    resumeSilence(): Promise<void>
    translate(i: number): Promise<void>
    furigana(i: number): Promise<void>
    partnerName(): Promise<string>
    onPartnerName(cb: (name: string) => void): void
    onTranscript(cb: (t: Line[]) => void): void
    onAudio(cb: (wav: Uint8Array, mood?: Mood) => void): void
    avatar(): Promise<Avatar>
    onAvatar(cb: (avatar: Avatar) => void): void
    facts(): Promise<Fact[]>
    editFact(id: string, to: string): Promise<void>
    deleteFact(id: string): Promise<void>
    onFacts(cb: (facts: Fact[], added: Fact[]) => void): void
    partnerFacts(): Promise<PartnerFact[]>
    editPartnerFact(id: string, to: string): Promise<void>
    deletePartnerFact(id: string): Promise<void>
    onPartnerFacts(cb: (partnerFacts: PartnerFact[]) => void): void
  }
}).hanashi

// Electron puts "Error invoking remote method 'x': Error: " before the message.
export const reason = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
