import type { AvatarImages, AvatarSlot, Model } from '../../main/avatar'
import type { ServiceStatus } from '../../main/services'
import type { Settings } from '../../main/settings'

export type { Settings }
export type Save = (changes: Partial<Settings>) => void

// The IPC calls of the Settings screen.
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
  }
}).hanashi

// Electron puts "Error invoking remote method 'x': Error: " before the message.
export const reason = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
