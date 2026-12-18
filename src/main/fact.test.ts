import { expect, test } from 'vitest'
import { newFacts, type Fact } from './fact'

const fact = (id: string): Fact => ({ id, text: id, quote: id, sessions: 0 })

test('new facts gather until Memory is opened, and a deleted fact is no longer new', () => {
  let fresh = newFacts([], [fact('a')], [fact('a')])
  fresh = newFacts(fresh, [fact('a'), fact('b')], [fact('b')])
  expect(fresh).toEqual(['a', 'b'])
  expect(newFacts(fresh, [fact('b')], [])).toEqual(['b'])
})
