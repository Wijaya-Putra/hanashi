import { expect, test } from 'vitest'
import type { Fact } from '../main/fact'
import { leaveMemory, newFacts } from './newFacts'

const fact = (id: string): Fact => ({ id, text: id, quote: id, sessions: 0 })

test('new facts gather until Memory is opened, and a deleted fact is no longer new', () => {
  let ids = newFacts([], [fact('a')], [fact('a')])
  ids = newFacts(ids, [fact('a'), fact('b')], [fact('b')])
  expect(ids).toEqual(['a', 'b'])
  expect(newFacts(ids, [fact('b')], [])).toEqual(['b'])
})

test('leaving Memory clears only the facts that were new when it was opened', () => {
  const seen = ['a']
  const ids = newFacts(seen, [fact('a'), fact('b')], [fact('b')]) // b is learned while Memory is open
  expect(leaveMemory(ids, seen)).toEqual(['b'])
})
