// Tucano on screen, the rules of its balloon: where it opens, what it offers first, which text goes in a
// field, and which approvals it may take.
import { describe, expect, it } from 'vitest'
import { screenApproval } from '../src/shared/screen-approval'
import { areaBetween, balloonShape, CARD, PAD, placeCard, splitDraft, suggestionsFor, without } from '../src/shared/screen'
import type { Approval } from '../src/shared/types'

const area = { x: 0, y: 30, w: 1512, h: 920 }

describe('where the balloon opens', () => {
  it('at the bottom, in the middle, with nothing clicked', () => {
    const p = placeCard(area)
    expect(p).toMatchObject({ grows: 'up', y: 922 })
    expect(p.x).toBe((1512 - CARD) / 2)
  })
  it('under what was clicked, with the face by a small thing', () => {
    const p = placeCard(area, { x: 1300, y: 300, w: 80, h: 30 })
    expect(p).toMatchObject({ grows: 'down', y: 374 })
    expect(p.x + CARD).toBeLessThanOrEqual(1512 - 18)
    expect(p.x + p.stand + 23).toBe(1340)
  })
  it('over it, when there is no room under it', () => {
    expect(placeCard(area, { x: 200, y: 800, w: 500, h: 60 })).toMatchObject({ grows: 'up', y: 786 })
  })
  it('beside it, when it is as tall as the screen', () => {
    expect(placeCard(area, { x: 20, y: 60, w: 500, h: 860 }).x).toBe(536)
    expect(placeCard(area, { x: 1000, y: 60, w: 500, h: 860 }).x).toBe(1000 - 16 - CARD)
  })
  it('by the pointer, when it takes the whole screen, and never off it', () => {
    for (const at of [{ x: 5, y: 40 }, { x: 1500, y: 940 }, { x: 700, y: 500 }]) {
      const p = placeCard(area, { x: 0, y: 30, w: 1512, h: 920 }, at)
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x + CARD).toBeLessThanOrEqual(1512)
      expect(p.y).toBeGreaterThanOrEqual(area.y + PAD.top)
      expect(p.y + 300).toBeLessThanOrEqual(area.y + area.h)
    }
  })
  it('on the screen it was clicked on, left of the main one', () => {
    const left = { x: -1920, y: 0, w: 1920, h: 1080 }
    const p = placeCard(left, { x: -200, y: 100, w: 150, h: 40 })
    expect(p.x).toBeGreaterThanOrEqual(-1920)
    expect(p.x + CARD).toBeLessThanOrEqual(0)
  })
})

describe('an area drawn with the pointer', () => {
  const display = { x: -1920, y: 0, w: 1920, h: 1080 }
  it('is the same whichever corner it starts from', () => {
    const box = { x: -500, y: 100, w: 200, h: 80 }
    expect(areaBetween({ x: -500, y: 100 }, { x: -300, y: 180 }, display)).toEqual(box)
    expect(areaBetween({ x: -300, y: 180 }, { x: -500, y: 100 }, display)).toEqual(box)
  })
  it('stays on the display it started on', () => {
    expect(areaBetween({ x: -100, y: 1000 }, { x: 300, y: 1400 }, display)).toEqual({ x: -100, y: 1000, w: 100, h: 80 })
  })
  it('is none when it is too small to have been meant', () => {
    expect(areaBetween({ x: -500, y: 100 }, { x: -300, y: 104 }, display)).toBeUndefined()
  })
})

describe('the light, where it sits over the balloon', () => {
  it('covers the whole display but the balloon, once', () => {
    const size = { w: 1280, h: 900 }
    const card = { x: 400, y: 500, w: 396, h: 100 }
    const holes = balloonShape(card, 20)
    const rows = without(size, holes)
    const at = (x: number, y: number) => rows.filter((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h).length
    for (const [x, y] of [[10, 10], [399, 550], [797, 550], [500, 499], [500, 601], [401, 501], [1279, 899]] as const) expect(at(x, y), `${x},${y}`).toBe(1)
    for (const [x, y] of [[401, 550], [500, 501], [795, 550], [443, 480]] as const) expect(at(x, y), `${x},${y}`).toBe(0)
    expect(without(size, [])).toEqual([{ x: 0, y: 0, ...size }])
    // Partly off the display, as by its edge.
    expect(without({ w: 100, h: 100 }, [{ x: 80, y: -10, w: 50, h: 40 }])).toEqual([{ x: 0, y: 0, w: 80, h: 30 }, { x: 0, y: 30, w: 100, h: 70 }])
  })
})

describe('what it offers first', () => {
  const of = (element?: { role: string; name?: string; value?: string; editable?: true }) => suggestionsFor({ app: 'X', ...(element ? { element } : {}) })
  it('goes by what was clicked', () => {
    expect(of()).toEqual(['summary', 'todo'])
    expect(of({ role: 'field', value: 'Temos cestas de café.', editable: true })).toEqual(['better', 'shorter', 'mistakes'])
    expect(of({ role: 'field', value: '', editable: true })).toEqual(['write'])
    expect(of({ role: 'field', name: 'Resposta para a cliente', editable: true })).toEqual(['write'])
    expect(of({ role: 'text', name: 'Erro 504: o servidor não respondeu' })).toEqual(['explain', 'solve'])
    for (const n of ['1,9%', 'R$ 31.400', '$1,200.50', '-12', '(3.4%)']) expect(of({ role: 'cell', name: n }), n).toEqual(['why', 'explain'])
    expect(of({ role: 'text', name: 'Oi, Ana. '.repeat(20) })).toEqual(['reply', 'summary', 'todo'])
    expect(of({ role: 'button', name: 'Publicar' })).toEqual(['explain', 'todo'])
  })
  it('goes by what is inside an area', () => {
    const area = (text?: string) => suggestionsFor({ app: 'X', area: text ? { text } : {}, text: 'Oi, Ana. '.repeat(20) })
    expect(area('Erro 504')).toEqual(['explain', 'solve'])
    expect(area('Oi, Ana. '.repeat(20))).toEqual(['reply', 'summary', 'todo'])
    expect(area()).toEqual(['explain', 'todo'])
  })
})

describe('a text for the field', () => {
  it('is the one block of the answer', () => {
    expect(splitDraft('Ficou assim:\n\n```\nCafé de sábado.\nPeça até sexta.\n```\n\nQuer mais curto?')).toEqual({ before: 'Ficou assim:', draft: 'Café de sábado.\nPeça até sexta.', after: 'Quer mais curto?' })
    expect(splitDraft('```text\noi\n```')).toEqual({ before: '', draft: 'oi', after: '' })
    expect(splitDraft('```sh\nls\n```')).toMatchObject({ draft: 'ls', code: true })
  })
  it('is none with no block, two, an empty one, or one still being written', () => {
    for (const t of ['só texto', '```\na\n```\n\n```\nb\n```', '```\n\n```', '```\npela metade']) expect(splitDraft(t), t).toBeUndefined()
  })
})

describe('an approval in the balloon', () => {
  const a = (over: Partial<Approval> = {}): Approval => ({ id: 'a1', hash: '', agentId: 'x', conversationId: 'c', messageId: 'm', connectorId: 'gmail', connectorName: 'Gmail', tool: 'send_email', args: { to: 'marcos@example.com', body: 'Oi, Marcos.\nSua cesta chega na quinta.' }, why: 'Você pediu.', highRisk: false, state: 'pending', createdAt: 0, expiresAt: 0, ...over })
  it('is said whole', () => {
    expect(screenApproval(a())).toEqual({ id: 'a1', action: 'send email', connector: 'Gmail', why: 'Você pediu.', lines: [{ label: 'to', value: 'marcos@example.com' }], texts: [{ label: 'body', value: 'Oi, Marcos.\nSua cesta chega na quinta.' }] })
    const long = 'x'.repeat(5000)
    expect(screenApproval(a({ args: { body: long } }))!.texts[0]!.value).toBe(long)
  })
  it("is Tucano's own to take when something would go unread, or it has a card of its own", () => {
    expect(screenApproval(a({ args: { to: 'x', options: { bcc: 'hidden@example.com' } } }))).toBeUndefined()
    expect(screenApproval(a({ highRisk: true }))).toBeUndefined()
    expect(screenApproval(a({ account: 'p1' }))).toBeUndefined()
    expect(screenApproval(a({ state: 'approved' }))).toBeUndefined()
    expect(screenApproval(a({ tool: 'request_access' }))).toBeUndefined()
    for (const connectorId of ['computador', 'navegador', 'apps', 'whatsapp', 'cofre']) expect(screenApproval(a({ connectorId })), connectorId).toBeUndefined()
  })
})
