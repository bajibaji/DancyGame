import { Children, isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ui = vi.hoisted(() => {
  const dialog = {
    open: false,
    showModal: vi.fn(),
    close: vi.fn(),
  }
  const state = {
    sceneId: 'pw05a',
    visited: ['p01a', 'p03c', 'pw05a'],
    history: [],
    clues: [],
    started: true,
    ending: null as string | null,
    recapPending: true,
    recapOpen: false,
    resume: vi.fn(),
    start: vi.fn(),
    deferRecap: vi.fn(),
    dismissRecap: vi.fn(),
  }
  return {
    dialog,
    state,
    pathname: '/',
    previousPath: { current: '/' },
    effects: [] as (() => void | (() => void))[],
    navigate: vi.fn(),
  }
})

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (setup: () => void | (() => void)) => { ui.effects.push(setup) },
  useMemo: (build: () => unknown) => build(),
  useRef: (initial: unknown) => initial === null ? { current: ui.dialog } : ui.previousPath,
  useState: (initial: unknown) => [initial, vi.fn()],
}))
vi.mock('react-router-dom', () => ({
  useNavigate: () => ui.navigate,
  useLocation: () => ({ pathname: ui.pathname }),
}))
vi.mock('../src/stores/gameStore', () => ({
  useGameStore: (select?: (state: typeof ui.state) => unknown) => select ? select(ui.state) : ui.state,
}))

import ResumeRecap from '../src/components/game/ResumeRecap'
import TitlePage from '../src/pages/TitlePage'

interface ClickProps {
  children?: ReactNode
  onClick?: () => void
  onCancel?: (event: { preventDefault: () => void }) => void
  onKeyDown?: (event: { stopPropagation: () => void }) => void
}

function findAction(node: ReactNode, label: string): ReactElement<ClickProps> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<ClickProps>(child)) continue
    if (child.props.children === label && child.props.onClick) return child
    const found = findAction(child.props.children, label)
    if (found) return found
  }
}

function commitEffects() {
  const cleanups = ui.effects.splice(0).map((setup) => setup())
  return () => cleanups.forEach((cleanup) => cleanup?.())
}

afterEach(() => {
  ui.dialog.open = false
  ui.state.recapPending = true
  ui.state.recapOpen = false
  ui.state.started = true
  ui.state.ending = null
  ui.pathname = '/'
  ui.previousPath.current = '/'
  ui.effects = []
  vi.clearAllMocks()
})

describe('继续调查后的前情提要', () => {
  it.each(['/', '/settings', '/archive', '/story'])('%s 只有待看记录时不自动弹窗', (pathname) => {
    ui.pathname = pathname
    ResumeRecap()
    commitEffects()
    expect(ui.dialog.showModal).not.toHaveBeenCalled()
    expect(ui.state.dismissRecap).not.toHaveBeenCalled()
  })

  it('主页点击继续调查先启用提醒再进入剧情，关闭和继续均解除暂停', () => {
    const title = TitlePage()
    const action = findAction(title, '继续调查')
    expect(action).toBeDefined()
    ui.state.resume.mockImplementationOnce(() => { ui.state.recapOpen = true })
    action!.props.onClick!()
    expect(ui.state.resume).toHaveBeenCalledOnce()
    expect(ui.navigate).toHaveBeenCalledWith('/story')
    expect(ui.state.resume.mock.invocationCallOrder[0]).toBeLessThan(ui.navigate.mock.invocationCallOrder[0])
    expect(ui.state.start).not.toHaveBeenCalled()
    ui.pathname = '/story'
    const recap = ResumeRecap()
    ui.dialog.showModal.mockImplementationOnce(() => { ui.dialog.open = true })
    const cleanup = commitEffects()
    expect(ui.dialog.showModal).toHaveBeenCalledOnce()
    findAction(recap, '关闭')!.props.onClick!()
    expect(ui.state.dismissRecap).toHaveBeenCalledOnce()
    findAction(recap, '继续调查')!.props.onClick!()
    expect(ui.state.dismissRecap).toHaveBeenCalledTimes(2)
    expect(ui.navigate).toHaveBeenLastCalledWith('/story')
    cleanup()
    expect(ui.dialog.close).toHaveBeenCalledOnce()
  })

  it('继续按钮设置打开状态到路由完成之间，不被主页重渲染清掉', () => {
    ui.pathname = '/'
    ui.state.recapOpen = true
    ResumeRecap()
    commitEffects()
    expect(ui.state.deferRecap).not.toHaveBeenCalled()
    expect(ui.dialog.showModal).not.toHaveBeenCalled()
    ui.pathname = '/story'
    ResumeRecap()
    commitEffects()
    expect(ui.dialog.showModal).toHaveBeenCalledOnce()
  })

  it('未点击继续仍能重新开始，不打开旧档提醒', () => {
    ui.state.started = false
    const title = TitlePage()
    findAction(title, '开始调查')!.props.onClick!()
    expect(ui.state.start).toHaveBeenCalledOnce()
    expect(ui.state.resume).not.toHaveBeenCalled()
    expect(ui.navigate).toHaveBeenCalledWith('/story')
  })

  it.each(['/', '/settings', '/archive'])('离开剧情至 %s 时关闭原生弹窗，但保留待看记录', (pathname) => {
    ui.pathname = pathname
    ui.previousPath.current = '/story'
    ui.state.recapOpen = true
    ui.dialog.open = true
    ResumeRecap()
    commitEffects()
    expect(ui.dialog.showModal).not.toHaveBeenCalled()
    expect(ui.dialog.close).toHaveBeenCalledOnce()
    expect(ui.state.deferRecap).toHaveBeenCalledOnce()
    expect(ui.state.dismissRecap).not.toHaveBeenCalled()
    expect(ui.state.recapPending).toBe(true)
  })

  it('取消键关闭提要，键盘事件不传给剧情快捷键', () => {
    const recap = ResumeRecap()
    const cancel = { preventDefault: vi.fn() }
    const key = { stopPropagation: vi.fn() }
    recap.props.onCancel(cancel)
    recap.props.onKeyDown(key)
    expect(cancel.preventDefault).toHaveBeenCalledOnce()
    expect(ui.state.dismissRecap).toHaveBeenCalledOnce()
    expect(key.stopPropagation).toHaveBeenCalledOnce()
  })
})
