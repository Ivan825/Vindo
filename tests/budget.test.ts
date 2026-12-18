import {describe, expect, it} from 'vitest'
import {initialBudget, nextBudget, shares, type BudgetState, type LinkSample} from '../src/lib/budget'

const link = (id: string, sendRate: number, rtt: number | null, cap = 4_000_000): LinkSample => ({id, sendRate, rtt, cap})

function settle(links: LinkSample[], n = 3): BudgetState {
  let b = initialBudget()
  for (let i = 0; i < n; i++) b = nextBudget(b, links, i * 1000)
  return b
}

describe('nextBudget', () => {
  it('does not limit a single viewer', () => {
    let b = settle([link('a', 2_000_000, 40)])
    b = nextBudget(b, [link('a', 2_000_000, 400)], 5000)
    expect(b.total).toBeNull()
  })

  it('does not limit viewers whose paths are clear', () => {
    const b = settle([link('a', 2_000_000, 40), link('b', 2_000_000, 50), link('c', 2_000_000, 45)])
    expect(b.total).toBeNull()
  })

  it('cuts the total when round trips rise on most viewers at once', () => {
    let b = settle([link('a', 1_000_000, 40), link('b', 1_000_000, 40), link('c', 1_000_000, 40)])
    b = nextBudget(b, [link('a', 1_000_000, 330), link('b', 1_000_000, 320), link('c', 1_000_000, 60)], 5000)
    expect(b.total).toBe(2_550_000)
  })

  it('leaves one viewer with a slow path of its own to its own control', () => {
    let b = settle([link('a', 1_000_000, 40), link('b', 1_000_000, 40), link('c', 1_000_000, 40)])
    b = nextBudget(b, [link('a', 1_000_000, 400), link('b', 1_000_000, 45), link('c', 1_000_000, 42)], 5000)
    expect(b.total).toBeNull()
  })

  it('waits for a cut to drain before cutting again', () => {
    let b = settle([link('a', 1_000_000, 40), link('b', 1_000_000, 40)])
    const queued = [link('a', 1_000_000, 300), link('b', 1_000_000, 300)]
    b = nextBudget(b, queued, 5000)
    expect(b.total).toBe(1_700_000)
    b = nextBudget(b, queued, 6000)
    expect(b.total).toBe(1_700_000)
    b = nextBudget(b, [link('a', 900_000, 300), link('b', 900_000, 300)], 7000)
    expect(b.total).toBe(1_445_000)
  })

  it('grows back while every path is clear, and stops limiting at the caps', () => {
    let b: BudgetState = {total: 2_000_000, holdUntil: 0, minRtt: {a: 40, b: 40}}
    const clear = [link('a', 1_000_000, 45, 2_000_000), link('b', 1_000_000, 45, 2_000_000)]
    b = nextBudget(b, clear, 1000)
    expect(b.total).toBe(2_120_000)
    for (let t = 2; t < 20; t++) b = nextBudget(b, clear, t * 1000)
    expect(b.total).toBeNull()
  })

  it('holds steady in between: neither clear nor queued', () => {
    let b: BudgetState = {total: 2_000_000, holdUntil: 0, minRtt: {a: 40, b: 40}}
    b = nextBudget(b, [link('a', 1_000_000, 100), link('b', 1_000_000, 100)], 1000)
    expect(b.total).toBe(2_000_000)
  })

  it('never cuts below a floor', () => {
    let b: BudgetState = {total: 500_000, holdUntil: 0, minRtt: {a: 40, b: 40}}
    b = nextBudget(b, [link('a', 200_000, 400), link('b', 200_000, 400)], 1000)
    expect(b.total).toBe(600_000)
  })

  it("learns a new best round trip after a route change", () => {
    let b: BudgetState = {total: null, holdUntil: 0, minRtt: {a: 20, b: 20}}
    for (let t = 0; t < 200; t++) b = nextBudget(b, [link('a', 1e6, 150), link('b', 1e6, 150)], t * 1000)
    expect(b.minRtt.a).toBeGreaterThan(100)
  })
})

describe('shares', () => {
  it('gives every viewer its cap when not limiting', () => {
    expect(shares(null, [{id: 'a', cap: 3e6}, {id: 'b', cap: 1e6}])).toEqual({a: 3e6, b: 1e6})
  })

  it('splits in proportion to what each picture needs', () => {
    expect(shares(2_000_000, [{id: 'a', cap: 3e6}, {id: 'b', cap: 1e6}])).toEqual({a: 1_500_000, b: 500_000})
  })

  it('passes on what a small picture cannot use', () => {
    const s = shares(3_000_000, [{id: 'a', cap: 4e6}, {id: 'b', cap: 400_000}, {id: 'c', cap: 0}])
    expect(s.c).toBe(0)
    expect(s.b).toBeLessThanOrEqual(400_000)
    expect(s.a + s.b).toBeLessThanOrEqual(3_000_000)
  })
})
