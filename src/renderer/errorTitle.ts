// Error lines are one sentence from the engine; the alert card needs a short title above it.
export function errorTitle(text: string) {
  if (text.startsWith('Ollama is not reachable')) return "Can't reach Ollama"
  if (text.startsWith('Ollama')) return 'Ollama error'
  if (text.startsWith('whisper.cpp')) return "Can't reach whisper.cpp"
  if (text.startsWith('AivisSpeech')) return 'Voice error'
  if (text.includes(' is broken ')) return 'Broken file'
  return 'Something went wrong'
}
