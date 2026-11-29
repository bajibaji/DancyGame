import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ChoiceKey, EndingId, Epilogue, GameMeta, HistoryEntry, Scene, Snapshot } from '../game/types'
import { applyEffects, CHOICE_UNDO_MS, choose as engineChoose, createInitialState, decideEnding, LIMITS, makeSnapshot, restoreSnapshot } from '../game/engine'
import { choiceOffers } from '../game/choices'
import { solvePuzzle as engineSolvePuzzle } from '../game/puzzle'
import type { Recipe } from '../game/puzzle'
import { CHAPTERS, getScene, getSceneBaseId, RETIRED_OPENING_SCENES, START_SCENE } from '../content/index'
import { characterIdsInText } from '../game/characterNames'
import { isReleasedRecipe, isReleasedScene } from '../content/release'
import { shouldShowRecap } from '../game/recap'

interface GameStore {
  screen: string
  sceneId: string
  runSeed: number
  meta: GameMeta
  relationship: Record<string, number>
  flags: Record<string, boolean>
  clues: string[]
  memories: string[]
  solved: string[]
  appliedScenes: string[]
  visited: string[]
  history: HistoryEntry[]
  metCharacters: string[]
  started: boolean
  ending: EndingId | null
  epilogue: Epilogue | null
  snapshot: (Snapshot & { metCharacters: string[] }) | null
  lastActiveAt: number | null
  recapPending: boolean
  recapOpen: boolean
  start: () => void
  resume: () => void
  choose: (key: ChoiceKey, sceneId: string) => void
  advance: (scene: Scene) => void
  solvePuzzle: (a: string, b: string) => Recipe | null
  finishAutoEnding: () => void
  setEpilogue: (epilogue: Epilogue) => void
  meet: (text: string) => void
  undo: () => void
  repairScene: () => void
  reset: () => void
  setScreen: (screen: string) => void
  enterSession: (now: number) => void
  recordActive: (now: number) => void
  deferRecap: () => void
  dismissRecap: () => void
}

const initial = createInitialState(START_SCENE)

function migrateSave(persisted: unknown, version: number): GameStore {
  const state = (persisted ?? {}) as Partial<GameStore>
  if (version >= 2 || !state.meta) return state as GameStore
  return {
    ...state,
    meta: {
      ...state.meta,
      relation: Math.min(LIMITS.relation[1], state.meta.relation * 2),
    },
  } as GameStore
}

function validSceneId(state: GameStore): string {
  if (getScene(state.sceneId)) return state.sceneId
  if (RETIRED_OPENING_SCENES[state.sceneId]) return RETIRED_OPENING_SCENES[state.sceneId]
  for (let i = state.visited.length - 1; i >= 0; i--) {
    const id = RETIRED_OPENING_SCENES[state.visited[i]] ?? state.visited[i]
    if (getScene(id)) return id
  }
  return START_SCENE
}

function mergeRaw(saved: unknown, current: GameStore): GameStore {
  const merged = { ...current, ...(saved as Partial<GameStore>) }
  const remap = (ids: string[]) => ids.some((id) => RETIRED_OPENING_SCENES[id])
    ? Array.from(new Set(ids.map((id) => RETIRED_OPENING_SCENES[id] ?? id)))
    : ids
  const state: GameStore = {
    ...merged,
    visited: remap(merged.visited),
    appliedScenes: remap(merged.appliedScenes),
    meta: { ...merged.meta, world: merged.meta?.world ?? 0 },
    runSeed: Number.isInteger(merged.runSeed) && merged.runSeed >= 0 && merged.runSeed <= 0xffffffff ? merged.runSeed : 0,
    lastActiveAt: typeof merged.lastActiveAt === 'number' && Number.isFinite(merged.lastActiveAt) && merged.lastActiveAt > 0 ? merged.lastActiveAt : null,
    recapPending: Boolean(merged.recapPending) && merged.started && !merged.ending && isReleasedScene(merged.sceneId),
    recapOpen: false,
  }
  if (!isReleasedScene(state.sceneId) || state.ending || state.sceneId === 'c0609' || state.visited.includes('c0609')) return state
  const notebookSource = state.sceneId === 'c0614b' || state.visited.includes('c0614b') || state.appliedScenes.includes('c0614b')
  if (notebookSource || !state.clues.includes('C22')) return state
  return { ...state, clues: state.clues.filter((id) => id !== 'C22') }
}

function resumeOpening(state: GameStore, requestedId: string): string {
  if (!['c0101c', 'p03d', 'p03d_B', 'p03d_C'].includes(requestedId)) return requestedId
  if (!state.history.some((entry) => entry.sceneId === 'p16c' && entry.next === 'c0101a')) return requestedId
  const previous = state.history.find((entry) => entry.sceneId === 'c0101c' && /^lab01a(?:_[BC])?$/.test(entry.next ?? ''))
  if (previous?.next) return previous.next
  return getScene('p16c')!.options!.find((option) => option.effects.flags?.some((flag) => state.flags[flag]))?.next ?? 'lab01a'
}

function mergeSave(saved: unknown, current: GameStore): GameStore {
  const state = mergeRaw(saved, current)
  const sceneId = resumeOpening(state, validSceneId(state))
  const visited = state.visited.filter((id) => Boolean(getScene(id)))
  const appliedScenes = state.appliedScenes.filter((id) => Boolean(getScene(id)))
  const ordered = CHAPTERS.flatMap((chapter) => chapter.scenes).filter((scene) => !scene.inherits)
  const currentIndex = ordered.findIndex((scene) => scene.id === getSceneBaseId(sceneId))
  const reached = (id: string) => getSceneBaseId(sceneId) === id || [...visited, ...appliedScenes].some((seen) => getSceneBaseId(seen) === id)
  const passed = (id: string) => {
    const index = ordered.findIndex((scene) => scene.id === id)
    return index >= 0 && currentIndex >= index
  }
  const grantSources = reached('c0101a') ? ['c0101a'] : reached('p09b') ? ['p09b'] : []
  for (const id of ['lab02b', 'money02b', 'clock01b', 'ring01b', 'yuan04a', 'yuan04b', 'key02a', 'well03a', 'shaftreview01a', 'hill03a', 'hospital01b', 'video02b', 'list01b', 'identity01a']) {
    if (passed(id)) grantSources.push(id)
  }
  const missingClues = state.ending ? [] : Array.from(new Set(grantSources.flatMap((id) => getScene(id)?.effects?.clues ?? []))).filter((id) => !state.clues.includes(id))
  const ownedMemories = state.memories ?? []
  const missingMemories = state.ending ? [] : Array.from(new Set(grantSources.flatMap((id) => getScene(id)?.effects?.memories ?? []))).filter((id) => !ownedMemories.includes(id))
  if (sceneId === state.sceneId && visited.length === state.visited.length && appliedScenes.length === state.appliedScenes.length && !missingClues.length && !missingMemories.length) return state
  return { ...state, sceneId, visited, appliedScenes, clues: [...state.clues, ...missingClues], memories: [...ownedMemories, ...missingMemories] }
}

function withSceneEffects(state: GameStore, requestedId: string): Partial<GameStore> {
  const sceneId = resumeOpening(state, requestedId)
  if (!isReleasedScene(sceneId)) return { sceneId }
  const scene = getScene(sceneId)
  const visited =
    state.visited[state.visited.length - 1] === sceneId ? state.visited : [...state.visited, sceneId]
  if (!scene || state.appliedScenes.includes(sceneId)) {
    return { sceneId, visited }
  }
  if (!scene.effects) {
    return { sceneId, visited, appliedScenes: [...state.appliedScenes, sceneId] }
  }
  const applied = applyEffects(
    {
      sceneId: state.sceneId,
      runSeed: state.runSeed,
      meta: state.meta,
      relationship: state.relationship,
      flags: state.flags,
      clues: state.clues,
      memories: state.memories,
      solved: state.solved,
      appliedScenes: state.appliedScenes,
      visited: state.visited,
      history: state.history,
    },
    scene.effects,
  )
  return {
    sceneId,
    visited,
    meta: applied.meta,
    flags: applied.flags,
    clues: applied.clues,
    memories: applied.memories,
    appliedScenes: [...state.appliedScenes, sceneId],
  }
}

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => ({
      screen: 'title',
      lastActiveAt: null,
      recapPending: false,
      recapOpen: false,
      sceneId: initial.sceneId,
      runSeed: initial.runSeed,
      meta: initial.meta,
      relationship: initial.relationship,
      flags: initial.flags,
      clues: initial.clues,
      memories: initial.memories,
      solved: initial.solved,
      appliedScenes: initial.appliedScenes,
      visited: initial.visited,
      history: initial.history,
      metCharacters: ['jiangjia'],
      started: false,
      ending: null,
      epilogue: null,
      snapshot: null,
      start: () => {
        const fresh = createInitialState(START_SCENE, Math.floor(Math.random() * 0x100000000))
        set({
          ...fresh,
          screen: 'story',
          lastActiveAt: Date.now(),
          recapPending: false,
          recapOpen: false,
          metCharacters: ['jiangjia'],
          started: true,
          ending: null,
          epilogue: null,
          snapshot: null,
        })
      },
      resume: () => {
        const state = get()
        const now = Date.now()
        const pending = state.started && !state.ending && isReleasedScene(state.sceneId) &&
          (state.recapPending || shouldShowRecap(state, state.lastActiveAt, now))
        set({ lastActiveAt: now, recapPending: pending, recapOpen: pending })
      },
      choose: (key, sceneId) => {
        const state = get()
        if (state.recapOpen || !isReleasedScene(state.sceneId)) return
        if (sceneId !== state.sceneId) return
        const scene = getScene(sceneId)
        if (!scene) return
        const offer = choiceOffers(scene, state.runSeed, state.flags).find((candidate) => candidate.key === key)
        if (!offer) return
        const { option } = offer
        const snapshot = {
          ...makeSnapshot({ ...state, ending: undefined, epilogue: undefined }),
          metCharacters: state.metCharacters,
        }
        const next = engineChoose(
          {
            sceneId: state.sceneId,
            runSeed: state.runSeed,
            meta: state.meta,
            relationship: state.relationship,
            flags: state.flags,
            clues: state.clues,
            memories: state.memories,
            solved: state.solved,
            appliedScenes: state.appliedScenes,
            visited: state.visited,
            history: state.history,
          },
          scene,
          option,
          key,
        )
        const base = { ...state, ...next, snapshot }
        const entered = withSceneEffects(base, option.next)
        set({ ...next, ...entered, snapshot, screen: 'story' })
      },
      advance: (scene) => {
        if (get().recapOpen || !isReleasedScene(get().sceneId)) return
        if (scene.id !== get().sceneId || scene.options?.length) return
        if (scene.ending) {
          if (scene.ending === 'auto' || scene.ending === 'good') get().finishAutoEnding()
          else set({ ending: scene.ending, screen: 'ending', snapshot: null })
          return
        }
        if (scene.next) {
          const entered = withSceneEffects(get(), scene.next)
          set({ ...entered, snapshot: null })
        }
      },
      solvePuzzle: (a, b) => {
        const state = get()
        if (state.recapOpen || !isReleasedRecipe([a, b])) return null
        const result = engineSolvePuzzle(
          {
            sceneId: state.sceneId,
            runSeed: state.runSeed,
            meta: state.meta,
            relationship: state.relationship,
            flags: state.flags,
            clues: state.clues,
            memories: state.memories,
            solved: state.solved,
            appliedScenes: state.appliedScenes,
            visited: state.visited,
            history: state.history,
          },
          a,
          b,
        )
        if (result.result) set({ meta: result.state.meta, solved: result.state.solved })
        return result.result
      },
      finishAutoEnding: () => {
        const state = get()
        if (state.recapOpen || !isReleasedScene(state.sceneId)) return
        const ending = decideEnding({
          sceneId: state.sceneId,
          runSeed: state.runSeed,
          meta: state.meta,
          relationship: state.relationship,
          flags: state.flags,
          clues: state.clues,
          memories: state.memories,
          solved: state.solved,
          appliedScenes: state.appliedScenes,
          visited: state.visited,
          history: state.history,
        })
        set({ ending, screen: 'ending', snapshot: null })
      },
      setEpilogue: (epilogue) => set({ epilogue }),
      meet: (text) => {
        const ids = characterIdsInText(text)
        if (ids.length === 0) return
        const current = get().metCharacters
        const union = Array.from(new Set([...current, ...ids]))
        if (union.length !== current.length) set({ metCharacters: union })
      },
      undo: () => {
        const state = get()
        if (state.recapOpen || !state.snapshot) return
        if (Date.now() - state.snapshot.at >= CHOICE_UNDO_MS) {
          set({ snapshot: null })
          return
        }
        const restored = restoreSnapshot(state.snapshot)
        set({ ...restored, metCharacters: state.snapshot.metCharacters, snapshot: null, screen: 'story' })
      },
      repairScene: () => {
        const state = get()
        const sceneId = validSceneId(state)
        const visited = state.visited.filter((id) => Boolean(getScene(id)))
        const appliedScenes = state.appliedScenes.filter((id) => Boolean(getScene(id)))
        if (sceneId !== state.sceneId || visited.length !== state.visited.length || appliedScenes.length !== state.appliedScenes.length) {
          set({ sceneId, visited, appliedScenes })
        }
      },
      reset: () => {
        const fresh = createInitialState(START_SCENE)
        set({
          ...fresh,
          screen: 'title',
          lastActiveAt: null,
          recapPending: false,
          recapOpen: false,
          metCharacters: ['jiangjia'],
          started: false,
          ending: null,
          epilogue: null,
          snapshot: null,
        })
      },
      setScreen: (screen) => set({ screen }),
      enterSession: (now) => {
        const state = get()
        if (!state.started) return
        set({ lastActiveAt: now, recapPending: state.recapPending || shouldShowRecap(state, state.lastActiveAt, now) })
      },
      recordActive: (now) => {
        if (get().started) set({ lastActiveAt: now })
      },
      deferRecap: () => set({ recapOpen: false }),
      dismissRecap: () => set({ recapPending: false, recapOpen: false, lastActiveAt: Date.now() }),
    }),
    {
      name: 'jiangjia.save.v1',
      version: 3,
      migrate: migrateSave,
      merge: mergeSave,
      partialize: (state) => ({
        screen: state.screen,
        sceneId: state.sceneId,
        runSeed: state.runSeed,
        meta: state.meta,
        relationship: state.relationship,
        flags: state.flags,
        clues: state.clues,
        memories: state.memories,
        solved: state.solved,
        appliedScenes: state.appliedScenes,
        visited: state.visited,
        history: state.history,
        metCharacters: state.metCharacters,
        started: state.started,
        lastActiveAt: state.lastActiveAt,
        recapPending: state.recapPending,
        ending: state.ending,
        epilogue: state.epilogue,
      }),
    },
  ),
)
