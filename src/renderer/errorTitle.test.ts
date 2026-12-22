import { expect, test } from 'vitest'
import { errorTitle } from './errorTitle'

test('an error line gets a short alert title from the service that failed', () => {
  expect(errorTitle('Ollama is not reachable at http://127.0.0.1:11434 (fetch failed). Start Ollama and try again.')).toBe("Can't reach Ollama")
  expect(errorTitle('Ollama at http://127.0.0.1:11434 gave an error (model failed to load). Close other programs')).toBe('Ollama error')
  expect(errorTitle('whisper.cpp is not reachable at http://127.0.0.1:8080 (x). Start whisper-server and try again.')).toBe("Can't reach whisper.cpp")
  expect(errorTitle('AivisSpeech voice failed at http://127.0.0.1:10101 (x). Start AivisSpeech and try again.')).toBe('Voice error')
  expect(errorTitle('AivisSpeech: Voice "X" not found. Choose another voice in Settings, then start a new session.')).toBe('Voice error')
  expect(errorTitle('The profile file C:/p.json is broken (bad JSON). Fix or delete it and restart the app.')).toBe('Broken file')
  expect(errorTitle('Microphone denied')).toBe('Something went wrong')
})
