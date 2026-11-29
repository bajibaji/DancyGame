import { afterEach, describe, expect, it, vi } from 'vitest'
import { getScene, getSceneBaseId, RETIRED_OPENING_SCENES } from '../src/content/index'
import { CHOICE_UNDO_MS, createInitialState } from '../src/game/engine'
import { choiceOffers } from '../src/game/choices'
import { resolveSceneBody, resolveSceneFollowUps, resolveSceneProgress } from '../src/game/narrative'
import { PUZZLES, assistFor, judgePuzzle, puzzleStatus } from '../src/game/puzzles'
import type { ChoiceKey } from '../src/game/types'

const SAVE_KEY = 'jiangjia.save.v1'

async function loadStore(saved?: unknown, version = 2) {
  const entries = new Map<string, string>()
  if (saved) entries.set(SAVE_KEY, JSON.stringify({ version, state: saved }))
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  }
  vi.stubGlobal('window', { localStorage: storage })
  vi.resetModules()
  const { useGameStore } = await import('../src/stores/gameStore')
  expect(useGameStore.persist.hasHydrated()).toBe(true)
  return { store: useGameStore, storage }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('序章两次查证与跨章交接', () => {
  const puzzle = PUZZLES.find(({ id }) => id === 'pz11')!
  const directions = ['A', 'B', 'C'] as const
  const routes = directions.flatMap((search) => directions.map((handoff) => ({ search, handoff })))

  it.each(routes)('搜寻 $search、交接 $handoff：两张材料按时开放，解题或跳过均可进第一章', async ({ search, handoff }) => {
    const { store, storage } = await loadStore({ ...createInitialState('p01a', 11), started: true }, 3)
    const pick = (id: string): ChoiceKey => id === 'p04c' ? search : id === 'p08f' ? handoff : 'A'
    const seen = new Set<string>()
    const answer = handoff !== 'B'

    while (store.getState().sceneId !== 'c0101c') {
      const state = store.getState()
      const scene = getScene(state.sceneId)!
      expect(seen.has(scene.id), scene.id).toBe(false)
      seen.add(scene.id)

      if (getSceneBaseId(scene.id) === 'p04a') expect(state.clues).not.toContain('C27')
      if (getSceneBaseId(scene.id) === 'p05a') expect(state.clues).toContain('C27')
      if (getSceneBaseId(scene.id) === 'p09a') expect(puzzleStatus(puzzle, scene.chapter, state.clues, state.solved)).toBe('locked-clues')
      if (scene.id === 'p09b') {
        expect(state.clues).toEqual(expect.arrayContaining(['C27', 'C28']))
        expect(puzzleStatus(puzzle, scene.chapter, state.clues, state.solved)).toBe('ready')
        expect(judgePuzzle(puzzle, ['A'])).toBe(false)
        expect(assistFor(puzzle, 2).excluded).toEqual(['A', 'B'])
        expect(assistFor(puzzle, 3).excluded).not.toContain('C')
        expect(judgePuzzle(puzzle, ['C'])).toBe(true)
        if (answer) expect(state.solvePuzzle('C27', 'C28')?.id).toBe('D11')
      }
      if (scene.id === 'c0101a') {
        expect(resolveSceneFollowUps(scene, state.solved)).toHaveLength(answer ? 1 : 0)
        for (const id of ['C27', 'C28']) expect(state.clues.filter((card) => card === id)).toHaveLength(1)
      }

      if (scene.options) {
        const offers = choiceOffers(scene, state.runSeed, state.flags)
        const offer = offers.find(({ option }) => option.key === pick(scene.id))!
        state.choose(offer.key, scene.id)
      } else {
        expect(scene.next, scene.id).toBeDefined()
        state.advance(scene)
      }
    }

    expect(seen.size).toBe(44)
    for (const id of ['p04a', 'p05a', 'p09a']) expect([...seen].some((seenId) => getSceneBaseId(seenId) === id), id).toBe(true)
    expect(store.getState().history).toHaveLength(14)
    const saved = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(saved.state, saved.version)
    expect(reloaded.getState()).toMatchObject({ sceneId: 'c0101c', runSeed: 11, clues: saved.state.clues, solved: answer ? ['D11'] : [], history: saved.state.history })
  })

  it.each([
    ['p04c', 'p05a', '沿马宏图离席的方向找人。'],
    ['p08c', 'p09a', '先跟叶小满说，现在不能认人。'],
    ['p16c', 'lab01a', '去老厂，找竖井。'],
  ])('旧档已选 %s 后从 %s 原地续读', async (before, current, label) => {
    const choice = { sceneId: before, chapter: 'prologue', choice: 'A', label, at: 100, next: current }
    const saved = { ...createInitialState(current, 11), started: true, visited: [before, current], appliedScenes: [before, current], history: [choice] }
    const { store } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ sceneId: current, history: [choice], runSeed: 11, meta: saved.meta })
    store.getState().advance(getScene(current)!)
    expect(store.getState().sceneId).toBe(getScene(current)!.next)
    expect(store.getState().history).toEqual([choice])
  })

  it.each(['c0101a', 'c0101b', 'c0205a'])('已过交接的旧档 %s 只补材料，不补分、不重新结算', async (current) => {
    const saved = {
      ...createInitialState(current, 11), started: true, clues: ['C03', 'C27'], memories: ['M01'],
      visited: ['p16c', 'c0101a', current], appliedScenes: ['p16c', 'c0101a'], flags: { F_TO_OLDFACTORY: true },
    }
    const { store } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ ...saved, clues: expect.arrayContaining(['C03', 'C27', 'C28']), history: [], solved: [] })
    expect(new Set(store.getState().clues).size).toBe(store.getState().clues.length)
  })

  it('越过交接点的旧档补回记忆碎片', async () => {
    const saved = {
      ...createInitialState('c0101a', 11), started: true, clues: ['C03', 'C27', 'C28'], memories: [],
      visited: ['p16c', 'c0101a'], appliedScenes: ['p16c', 'c0101a'],
    }
    const { store } = await loadStore(saved, 3)
    expect(store.getState().memories).toContain('M01')
  })

  it('尚未交接的旧档不提前解锁推理，已结案档不补材料', async () => {
    const { store: pending } = await loadStore({ ...createInitialState('p16c', 11), started: true }, 3)
    expect(pending.getState().clues).toEqual([])
    pending.getState().choose('A', 'p16c')
    expect(pending.getState().sceneId).toMatch(/^lab01a(?:_[BC])?$/)
    expect(pending.getState().clues).toEqual([])

    const { store: ended } = await loadStore({ ...createInitialState('c0716a'), started: true, screen: 'ending', ending: 'bad', visited: ['c0101a', 'c0716a'] }, 3)
    expect(ended.getState()).toMatchObject({ sceneId: 'c0716a', screen: 'ending', ending: 'bad', clues: [] })
  })
})

describe('压缩序章后的旧档', () => {
  it.each(Object.entries(RETIRED_OPENING_SCENES))('%s 原地接入 %s，不回滚、不重算已选后果', async (from, to) => {
    const history = [{ sceneId: 'p01c', chapter: 'prologue', choice: 'A' as const, label: '旧版实际行动', at: 100, next: from, consequence: '旧版已经显示并结算的后果。' }]
    const saved = { ...createInitialState(from, 23), started: true, visited: ['p01a', from], appliedScenes: ['p01a', from], flags: { F_OPENING_PHOTO: true }, history }
    const { store, storage } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ sceneId: to, meta: saved.meta, runSeed: 23, flags: saved.flags, history, visited: ['p01a', to], appliedScenes: ['p01a', to] })
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(raw.state, raw.version)
    expect(reloaded.getState()).toMatchObject({ sceneId: to, meta: saved.meta, history })
  })

  it('多个旧幕合并后已读列表不重复渲染同一幕，历史原文仍保留', async () => {
    const visited = ['p01a', 'pw02b', 'pw02c', 'pw03a', 'pw03b', 'pw03c', 'pw04b']
    const saved = { ...createInitialState('pw04b', 23), started: true, visited, appliedScenes: visited }
    const { store } = await loadStore(saved, 3)
    expect(store.getState().visited).toEqual(['p01a', 'pw04b'])
    expect(store.getState().appliedScenes).toEqual(['p01a', 'pw04b'])
    expect(store.getState().meta).toEqual(saved.meta)
  })

  it.each(['F_TO_OLDFACTORY', 'F_TO_ARCHIVE', 'F_WAIT_LAB'])('旧章界已经做过调查的 %s 档不重播迁入首章的问询', async (flag) => {
    const history = [{ sceneId: 'p16c', chapter: 'prologue', choice: 'A' as const, label: '旧版已完成的调查安排', at: 100, next: 'c0101a' }]
    const saved = { ...createInitialState('c0101b', 23), started: true, visited: ['p16c', 'c0101a', 'c0101b'], appliedScenes: ['p16c', 'c0101a', 'c0101b'], flags: { [flag]: true }, history }
    const target = getScene('p16c')!.options!.find((option) => option.effects.flags!.includes(flag))!.next
    const { store, storage } = await loadStore(saved, 3)
    store.getState().advance(getScene('c0101b')!)
    expect(store.getState()).toMatchObject({ sceneId: target, history, meta: saved.meta })
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(raw.state, raw.version)
    expect(reloaded.getState()).toMatchObject({ sceneId: target, history, meta: saved.meta })
  })

  it('旧档停在首章已迁入的调查仍可继续，不倒回身份揭晓', async () => {
    const saved = { ...createInitialState('p12a', 23), started: true, visited: ['p09c', 'p03d', 'p12a'], appliedScenes: ['p12a'], clues: ['C03', 'C27', 'C28'], memories: ['M01'], flags: { F_BEAT_p11c_A: true } }
    const { store } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ ...saved })
    expect(getScene(store.getState().sceneId)!.chapter).toBe('ch01')
    store.getState().advance(getScene('p12a')!)
    expect(store.getState().sceneId).toBe('p12b')
  })
})

describe('游玩进度', () => {
  it('继承幕刷新保留所在支路，关键材料不提前补，撤回可切另一支且只结算一次', async () => {
    const scene = getScene('p04c')!
    const initial = { ...createInitialState(scene.id, 11), started: true }
    const { store, storage } = await loadStore(initial, 3)
    const offer = choiceOffers(scene, 11, {}).find(({ option }) => option.key === 'B')!
    store.getState().choose(offer.key, scene.id)
    const selected = store.getState()
    expect(selected.sceneId).toBe('p05a_B')
    expect(selected.clues.filter((id) => id === 'C27')).toHaveLength(1)
    expect(selected.clues).toContain('C03')
    expect(selected.clues).not.toContain('C28')
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(raw.state, raw.version)
    expect(reloaded.getState()).toMatchObject({ sceneId: 'p05a_B', meta: selected.meta, clues: selected.clues, flags: selected.flags, history: selected.history })
    const body = resolveSceneBody(getScene('p05a_B')!, selected.flags, selected.history.at(-1))
    expect(resolveSceneBody(getScene('p05a_B')!, reloaded.getState().flags, reloaded.getState().history.at(-1))).toBe(body)
    selected.undo()
    expect(store.getState()).toMatchObject({ sceneId: scene.id, clues: [], history: [] })
    const alternate = choiceOffers(scene, 11, {}).find(({ option }) => option.key === 'C')!
    store.getState().choose(alternate.key, scene.id)
    expect(store.getState().sceneId).toBe('p05a_C')
    expect(store.getState().clues.filter((id) => id === 'C27')).toHaveLength(1)
    expect(store.getState().flags.F_BEAT_p04c_B).toBeUndefined()
  })

  it('离开满四小时才待看提要，关闭与刷新不会重结算，重新开局清除旧提醒', async () => {
    const now = 1_900_000_000_000
    const { store, storage } = await loadStore({ ...createInitialState('pw05c', 17), started: true, lastActiveAt: now }, 3)
    const before = store.getState()
    before.enterSession(now + 4 * 60 * 60 * 1000 - 1)
    expect(store.getState().recapPending).toBe(false)
    store.getState().recordActive(now)
    store.getState().enterSession(now + 4 * 60 * 60 * 1000)
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    store.getState().resume()
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: true })
    store.getState().choose('A', 'pw05c')
    expect(store.getState()).toMatchObject({ sceneId: before.sceneId, history: before.history, meta: before.meta, runSeed: 17 })
    const saved = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reopened } = await loadStore(saved.state, saved.version)
    expect(reopened.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    expect(saved.state.recapOpen).toBeUndefined()
    reopened.getState().resume()
    expect(reopened.getState().recapOpen).toBe(true)
    reopened.getState().dismissRecap()
    expect(reopened.getState()).toMatchObject({ recapPending: false, sceneId: before.sceneId, meta: before.meta, history: before.history, runSeed: 17 })
    reopened.getState().enterSession(Date.now())
    expect(reopened.getState().recapPending).toBe(false)
    reopened.getState().start()
    expect(reopened.getState()).toMatchObject({ recapPending: false, sceneId: 'p01a', history: [] })
    reopened.getState().reset()
    expect(reopened.getState()).toMatchObject({ recapPending: false, lastActiveAt: null, started: false })
  })

  it('短时刷新与无时间的旧档不误弹，提要期间不能自动推进或撤销', async () => {
    const { store } = await loadStore({ ...createInitialState('pw05a', 29), started: true }, 3)
    expect(store.getState()).toMatchObject({ lastActiveAt: null, recapPending: false })
    store.getState().enterSession(1_900_000_000_000)
    expect(store.getState().recapPending).toBe(false)
    store.getState().recordActive(1_900_000_000_100)
    store.getState().enterSession(1_900_000_000_200)
    expect(store.getState().recapPending).toBe(false)
    store.getState().recordActive(1_900_000_000_000)
    store.getState().enterSession(1_900_000_000_000 + 4 * 60 * 60 * 1000)
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    store.getState().resume()
    store.getState().advance(getScene('pw05a')!)
    store.getState().undo()
    store.getState().finishAutoEnding()
    expect(store.getState()).toMatchObject({ sceneId: 'pw05a', recapPending: true, ending: null })
    store.getState().dismissRecap()
    store.getState().advance(getScene('pw05a')!)
    expect(store.getState().sceneId).toBe('pw05b')
  })


  it('主页等待与查看设置不消耗待看提要，只在主动继续时打开', async () => {
    vi.useFakeTimers()
    const last = 1_900_000_000_000
    const now = last + 4 * 60 * 60 * 1000
    vi.setSystemTime(now)
    const saved = { ...createInitialState('pw05a', 29), started: true, screen: 'title', lastActiveAt: last }
    const { store, storage } = await loadStore(saved, 3)
    store.getState().enterSession(now)
    expect(store.getState()).toMatchObject({ screen: 'title', recapPending: true, recapOpen: false })
    store.getState().recordActive(now + 60_000)
    store.getState().setScreen('settings')
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(raw.state, raw.version)
    expect(reloaded.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    reloaded.getState().resume()
    expect(reloaded.getState()).toMatchObject({ sceneId: saved.sceneId, meta: saved.meta, history: [], runSeed: 29, screen: 'settings', recapPending: true, recapOpen: true })
    reloaded.getState().dismissRecap()
    reloaded.getState().resume()
    expect(reloaded.getState()).toMatchObject({ recapPending: false, recapOpen: false })
  })

  it('直接点击继续也会检查离开时间，剧情页切回前台只待提醒、不强弹', async () => {
    vi.useFakeTimers()
    const last = 1_900_000_000_000
    const now = last + 4 * 60 * 60 * 1000
    vi.setSystemTime(now)
    const { store } = await loadStore({ ...createInitialState('pw05a', 29), started: true, lastActiveAt: last }, 3)
    store.getState().resume()
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: true })
    store.getState().dismissRecap()
    store.getState().recordActive(last)
    store.getState().enterSession(now)
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    store.getState().advance(getScene('pw05a')!)
    expect(store.getState().sceneId).toBe('pw05b')
  })

  it.each([
    { sceneId: 'pw05a', started: true, ending: null, lastActiveAt: null },
    { sceneId: 'pw05a', started: true, ending: null, lastActiveAt: Date.now() },
    { sceneId: 'p01a', started: false, ending: null, lastActiveAt: 100 },
    { sceneId: 'c0716a', started: true, ending: 'bad' as const, lastActiveAt: 100 },
    { sceneId: 'c0304a', started: true, ending: null, lastActiveAt: 100 },
  ])('继续 $sceneId 时不符合条件就不打开提要', async ({ sceneId, ...saved }) => {
    const { store } = await loadStore({ ...createInitialState(sceneId), ...saved }, 3)
    store.getState().resume()
    expect(store.getState()).toMatchObject({ recapPending: false, recapOpen: false })
  })

  it('弹窗未读就返回主页会延后提醒，不锁住档案操作，再继续仍可查看', async () => {
    const saved = { ...createInitialState('pw05a', 29), started: true, clues: ['C27', 'C28'], recapPending: true }
    const { store } = await loadStore(saved, 3)
    store.getState().resume()
    expect(store.getState().recapOpen).toBe(true)
    expect(store.getState().solvePuzzle('C27', 'C28')).toBeNull()
    store.getState().deferRecap()
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: false })
    expect(store.getState().solvePuzzle('C27', 'C28')?.id).toBe('D11')
    store.getState().resume()
    expect(store.getState()).toMatchObject({ recapPending: true, recapOpen: true, solved: ['D11'], sceneId: saved.sceneId })
  })

  it('已结案档点击继续不改变结案画面或重新触发提要', async () => {
    const saved = { ...createInitialState('c0716a', 29), started: true, ending: 'bad' as const, screen: 'ending', lastActiveAt: 100 }
    const { store } = await loadStore(saved, 3)
    store.getState().resume()
    expect(store.getState()).toMatchObject({ sceneId: saved.sceneId, ending: 'bad', screen: 'ending', recapPending: false, recapOpen: false, meta: saved.meta, history: [] })
  })

  it('第五章结束停在敬请期待，刷新不结算第六章，仍可撤销最后选择', async () => {
    const { store, storage } = await loadStore({ ...createInitialState('festivalbridgec', 19), started: true }, 3)
    const before = store.getState()
    const option = choiceOffers(getScene(before.sceneId)!, 19, before.flags)[0]
    before.choose(option.key, before.sceneId)
    expect(store.getState().sceneId).toBe('c0304a')
    expect(store.getState().appliedScenes).not.toContain('c0304a')
    expect(store.getState().ending).toBeNull()
    expect(store.getState().history).toHaveLength(1)
    store.getState().undo()
    expect(store.getState().sceneId).toBe('festivalbridgec')
    store.getState().choose(option.key, before.sceneId)
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reopened } = await loadStore(raw.state, raw.version)
    const state = reopened.getState()
    state.advance(getScene(state.sceneId)!)
    state.choose('A', state.sceneId)
    expect(reopened.getState()).toMatchObject({ sceneId: 'c0304a', ending: null, meta: raw.state.meta, history: raw.state.history })
    expect(reopened.getState().appliedScenes).not.toContain('c0304a')
  })

  it('后段旧档原位置与已有资料保留，无法继续后段但可复核开放材料', async () => {
    const saved = { ...createInitialState('c0614c', 8), started: true, clues: ['C22', 'C25'], memories: ['M09'], solved: ['D09'], visited: ['c0614b', 'c0614c'], appliedScenes: ['c0614b'], flags: { F62_MEMORY_TRUTH: true } }
    const { store } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ sceneId: saved.sceneId, runSeed: 8, flags: saved.flags, memories: saved.memories, solved: saved.solved })
    expect(store.getState().clues).toEqual(expect.arrayContaining(saved.clues))
    store.getState().advance(getScene(saved.sceneId)!)
    expect(store.getState().sceneId).toBe(saved.sceneId)
    expect(store.getState().solvePuzzle('C22', 'C25')).toBeNull()
  })

  it('已过新增竖井段的旧档补齐材料但不重放、不加分，已结案不补', async () => {
    const saved = { ...createInitialState('c0203a', 3), started: true, visited: ['c0202a', 'c0202b', 'c0202c', 'c0203a'], appliedScenes: ['c0202a'], clues: ['C07'] }
    const { store } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ sceneId: saved.sceneId, meta: saved.meta, clues: expect.arrayContaining(['C07', 'C29', 'C30', 'C31', 'C32']) })
    const { store: ended } = await loadStore({ ...saved, ending: 'bad', screen: 'ending' }, 3)
    expect(ended.getState()).toMatchObject({ ending: 'bad', clues: ['C07'] })
  })

  it('笔记本核验后刷新保留材料与结局旗标，过早的旧卡单独清理', async () => {
    const saved = { ...createInitialState('c0614c', 9), started: true, clues: ['C22'], visited: ['c0614b', 'c0614c'], appliedScenes: ['c0614b'], flags: { F62_MEMORY_TRUTH: true } }
    const { store, storage } = await loadStore(saved, 3)
    expect(store.getState()).toMatchObject({ clues: expect.arrayContaining(['C22']), flags: saved.flags })
    store.getState().setScreen('story')
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reloaded } = await loadStore(raw.state, raw.version)
    expect(reloaded.getState()).toMatchObject({ clues: store.getState().clues, flags: saved.flags })
    const { store: early } = await loadStore({ ...createInitialState('c0408a'), clues: ['C22'], flags: { F62_MEMORY_TRUTH: true } }, 3)
    expect(early.getState().clues).toContain('C22')
    expect(early.getState().flags).toEqual({ F62_MEMORY_TRUTH: true })
  })

  it('修复动作会把失效场景换回最近一个有效场景', async () => {
    const { store } = await loadStore({ ...createInitialState('p01a'), started: true }, 3)
    store.setState({ sceneId: 'c9999', visited: ['p01a', 'c9999'] })
    store.getState().repairScene()
    expect(store.getState()).toMatchObject({ sceneId: 'p01a', visited: ['p01a'] })
  })

  it('存档指向已删除的场景时回到最近一个有效场景', async () => {
    const { store } = await loadStore(
      { ...createInitialState('c9999'), started: true, visited: ['p01a', 'c9999'], appliedScenes: ['p01a'] },
      3,
    )
    expect(store.getState()).toMatchObject({ sceneId: 'p01a', started: true })
  })


  it('序章档从上一幕继续，不补做已结算的选择', async () => {
    const { store } = await loadStore({
      ...createInitialState('p01b'),
      started: true,
      visited: ['p01a', 'p01b'],
    })
    store.getState().advance(getScene('p01b')!)
    expect(store.getState()).toMatchObject({ sceneId: 'p01c', flags: {}, history: [], visited: ['p01a', 'p01b', 'p01c'] })

    const priorChoice = { sceneId: 'p01c', chapter: 'prologue', choice: 'A', label: '坐到她身边。', at: 100, next: 'p02a', consequence: '快门响过，叶小满才松开勾着椅腿的脚。' }
    const { store: resolved } = await loadStore({ ...createInitialState('p02a'), started: true, history: [priorChoice] })
    const { flags, history } = resolved.getState()
    expect(history).toEqual([priorChoice])
    expect(resolveSceneBody(getScene('p02a')!, flags, history[0])).toContain(priorChoice.consequence)
  })

  it('撤销恢复档案、旗帜、抵达记录与人物解锁，可重新选另一项', async () => {
    const { store } = await loadStore({ ...createInitialState('p04c'), started: true })
    const scene = getScene('p04c')!
    const offers = choiceOffers(scene, store.getState().runSeed, {})
    const collect = offers.find(({ option }) => option.key === 'B')!
    const alternate = offers.find(({ option }) => option.key === 'C')!
    store.getState().choose(collect.key, scene.id)
    store.getState().meet('柳湘')
    expect(store.getState().clues).toEqual(['C03', 'C27'])
    expect(store.getState().metCharacters).toContain('liuxiang')
    store.getState().undo()
    expect(store.getState()).toMatchObject({ sceneId: 'p04c', clues: [], flags: {}, visited: ['p04c'], history: [], metCharacters: ['jiangjia'] })
    store.getState().choose(alternate.key, scene.id)
    expect(store.getState().clues).toEqual(['C03', 'C27'])
    for (const flag of alternate.option.effects.flags ?? []) expect(store.getState().flags[flag]).toBe(true)
    for (const flag of collect.option.effects.flags ?? []) expect(store.getState().flags[flag]).toBeUndefined()
    expect(store.getState().history.map(({ choice }) => choice)).toEqual([alternate.key])
  })

  it('撤销时限结束后不允许回退', async () => {
    vi.useFakeTimers()
    const { store } = await loadStore({ ...createInitialState('c0302c'), started: true })
    const scene = getScene('c0302c')!
    store.getState().choose('A', scene.id)
    vi.advanceTimersByTime(CHOICE_UNDO_MS)
    store.getState().undo()
    expect(store.getState()).toMatchObject({ sceneId: 'crowd01a', snapshot: null })
    expect(store.getState().history).toHaveLength(1)
  })

  it('刷新保留实际后果且不重复结算，临时撤销不跨刷新', async () => {
    const { store, storage } = await loadStore({ ...createInitialState('c0302c'), started: true })
    const scene = getScene('c0302c')!
    const { option, key } = choiceOffers(scene, store.getState().runSeed, {})[2]
    store.getState().choose(key, scene.id)
    const raw = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reopened } = await loadStore(raw.state)
    const state = reopened.getState()
    expect(state).toMatchObject({ sceneId: option.next, snapshot: null, clues: raw.state.clues, flags: {}, history: raw.state.history })
    expect(state.meta).toEqual(raw.state.meta)
    expect(resolveSceneBody(getScene(option.next)!, state.flags, state.history[0])).toContain(option.consequence)
    expect(resolveSceneProgress(getScene(option.next)!, state.history[0])).toContain(option.progress)
  })

  it('同幕刷新和撤销不换牌，结算记录保存所按字母和实际行动', async () => {
    const scene = getScene('p01c')!
    const seed = Array.from({ length: 128 }, (_, i) => i).find((i) => choiceOffers(scene, i, {}).some(({ opportunity }) => opportunity))!
    const initial = { ...createInitialState(scene.id, seed), started: true }
    const { store, storage } = await loadStore(initial, 3)
    const offers = choiceOffers(scene, seed, {})
    const offer = offers.find(({ opportunity }) => opportunity)!
    store.getState().choose(offer.key, 'p03c')
    expect(store.getState().history).toEqual([])
    store.getState().choose(offer.key, scene.id)
    expect(store.getState().history[0]).toMatchObject({ choice: offer.key, label: offer.option.label, consequence: offer.option.consequence })
    store.getState().undo()
    const saved = JSON.parse(storage.getItem(SAVE_KEY)!)
    const { store: reopened } = await loadStore(saved.state, saved.version)
    expect(reopened.getState()).toMatchObject({ sceneId: scene.id, runSeed: seed, history: [], flags: {} })
    expect(choiceOffers(scene, reopened.getState().runSeed, reopened.getState().flags)).toEqual(offers)
  })

  it('暂未开放的终幕不能推进或结算，旧进度保持原位置', async () => {
    const { store } = await loadStore({ ...createInitialState('c0715c'), started: true })
    store.getState().choose('A', 'c0715c')
    store.getState().advance(getScene('c0716a')!)
    expect(store.getState()).toMatchObject({ sceneId: 'c0715c', ending: null, history: [] })
    store.getState().finishAutoEnding()
    expect(store.getState().ending).toBeNull()
  })

  it('旧版本关系值翻倍到新刻度，其他数值不动', async () => {
    const saved = {
      ...createInitialState('c0205'),
      started: true,
      meta: { clue: 8, relation: 10, danger: 2, memory: 3 },
    }
    const { store } = await loadStore(saved, 1)
    expect(store.getState().meta).toEqual({ world: 0, clue: 8, relation: 20, danger: 2, memory: 3 })
  })

})
