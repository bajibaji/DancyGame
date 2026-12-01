import { describe, expect, it } from 'vitest'
import { CHAPTERS, getScene, getSceneBaseId } from '../src/content'
import { choiceOffers } from '../src/game/choices'
import { choose, createInitialState } from '../src/game/engine'
import { resolveSceneBody } from '../src/game/narrative'

const openingChapters = CHAPTERS.filter(({ chapter }) => ['prologue', 'ch01'].includes(chapter))

describe('开场角色扮演的调查节拍', () => {
  it('前两章每组三幕都有具体的新矛盾、发现或人物请求，不能删成空过渡', () => {
    const hooks: [string, string][] = [
      ['p01b', '回不了消息的人'],
      ['pw01b', '满杯酒'],
      ['pw04b', '窄缝'],
      ['pw05b', '八点'],
      ['pw06b', '他答应八点来的'],
      ['p03b', '过了今天'],
      ['p04b', '去拿什么'],
      ['p05b', '鞋跟'],
      ['p06b', '更早'],
      ['p06e', '皮肤'],
      ['p07b', '不存在的门'],
      ['p08b', '回过家'],
      ['p08e', '没有桶底'],
      ['p09b', '人群没有散'],
      ['p03e', '取货人'],
      ['p02b', '另有一笔'],
      ['p10b', '后厨外'],
      ['p11b', '儿子在等父亲'],
      ['p12b', '桶边找到了包'],
      ['p13b', '蓝格纸'],
      ['p14b', '材料能不能看一下'],
      ['p15b', '法人另有其人'],
      ['p16b', '半山，竖井'],
      ['c0101b', '为什么选婚礼'],
      ['lab01b', '也没叫马宏图提前回家'],
      ['lab03b', '附着物'],
      ['c0102b', '从外面关的门'],
      ['lab02b', '特意少喝酒'],
      ['feast01b', '得清醒'],
      ['guest01b', '他家能看吗'],
      ['feast02b', '为那次外出作过准备'],
      ['family01b', '有人在等自己'],
      ['family02b', '孔云'],
      ['money01b', '杜衡向马宏图付款'],
      ['c0103b', '有人曾在外头等'],
      ['money02b', '最后一笔付出时，杜衡已经知道不会有货'],
      ['money03b', '纸角照片'],
      ['stock01b', '报废的东西'],
      ['c0104b', '他父亲的名字'],
      ['ask01b', '提前关心那口井'],
      ['c0105b', '如果他不是推车的人'],
      ['clock01b', '车后又多了一个人影'],
      ['clock02b', '车到这儿停过'],
      ['review01b', '不是嘉兴六岁时的屋子'],
      ['c0106b', '你姓江'],
      ['c0107b', '闻茉的领用签名'],
      ['school01b', '半个「禾」'],
      ['c0108b', '地图册'],
      ['handoff01b', '袁衷'],
    ]
    expect(hooks).toHaveLength(openingChapters.flatMap(({ scenes }) => scenes.filter(({ options }) => options)).length)
    for (const [id, anchor] of hooks) expect(getScene(id)!.body, id).toContain(anchor)
    for (const chapter of openingChapters) for (const decision of chapter.scenes.filter(({ options }) => options)) {
      for (const option of decision.options!) {
        const first = getScene(option.next)!
        if (first.chapter === chapter.chapter) expect(hooks.some(([id]) => id === first.next), decision.id).toBe(true)
        else expect(getScene(first.next!)!.body, decision.id).toMatch(/为什么选婚礼|前夜二十三点四十二分/)
      }
    }
  })

  it.each(openingChapters)('$title 按真实路径每三幕选择，三路均能到下一决定', ({ chapter, scenes }) => {
    const checked = new Set<string>()
    const walk = (id: string, gap: number) => {
      const scene = getScene(id)!
      if (scene.chapter !== chapter) return
      const key = id + ':' + gap
      if (checked.has(key)) return
      checked.add(key)
      expect(gap + 1, id).toBeLessThanOrEqual(3)
      if (scene.options) {
        expect(gap + 1, id).toBe(3)
        expect(scene.options.map(({ key }) => key), id).toEqual(['A', 'B', 'C'])
        const next = scene.options.map(({ next }) => getScene(next)!)
        expect(new Set(next.map((target) => target.next)).size, id).toBe(1)
        if (next[0].chapter === chapter) expect(new Set(next.map(({ id }) => id)).size, id).toBe(3)
        else expect(next[0].variants).toHaveLength(3)
        for (const option of scene.options) walk(option.next, 0)
      } else {
        expect(scene.next, id).toBeDefined()
        walk(scene.next!, gap + 1)
      }
    }
    walk(scenes[0].id, 0)
    expect(new Set([...checked].map((key) => key.split(':')[0])).size).toBe(scenes.length)
  })

  it('每个实际行动在下一组选项前有独立回应，随机替代也不会串用另外两条后果', () => {
    for (const chapter of openingChapters) for (const scene of chapter.scenes) {
      if (!scene.options) continue
      for (let seed = 0; seed < 48; seed++) {
        const flags = { F_WEDDING_BLANK_CARD: true, F_P_WITNESS_VAN: true, MONEY01_0: true, FEAST01_0: true }
        const offers = choiceOffers(scene, seed, flags)
        const responses = new Set<string>()
        for (const { option } of offers) {
          const state = choose({ ...createInitialState(scene.id, seed), flags }, scene, option)
          let target = getScene(option.next)!
          const arrival = state.history.at(-1)
          const arrived = resolveSceneBody(target, state.flags, arrival)
          expect(arrived, scene.id).toContain(option.consequence)
          const recalled: string[] = [resolveSceneBody(target, state.flags)]
          while (!target.options) {
            for (const recall of target.recalls ?? []) {
              if (!state.flags[recall.flag] || !option.effects.flags?.includes(recall.flag)) continue
              recalled.push(recall.text)
              expect(resolveSceneBody(target, state.flags), scene.id).toContain(recall.text)
            }
            target = getScene(target.next!)!
          }
          expect(recalled[0].length, scene.id + '/' + option.key).toBeGreaterThanOrEqual(200)
          responses.add(recalled.join('|'))
        }
        expect(responses.size, scene.id + '/' + seed).toBe(3)
      }
    }
  })

  it('第二幕的打断直接接到第三幕动作，决定只在选择幕交回玩家', () => {
    const second = getScene('p01b')!
    const third = getScene(second.next!)!
    expect(second.body.split(/\n\n/).at(-1)).toBe('你还没按下接听，摄影师已在桌外举起相机：「先别动，新郎也过来。」')
    expect(second.body).not.toContain('等你决定先听哪一边')
    expect(third.body.startsWith('杜衡应声从邻桌过来')).toBe(true)
    expect(third.body).toContain('来电没有停')
    expect(third.body).toContain('勾着袖口的手始终没松')
    expect(third.options).toHaveLength(3)
  })

  it('首次行动先处理完市局来电，再接回空椅谈话，随机替代也不漏回拨', () => {
    const opening = ['p01a', 'p01b', 'p01c'].map((id) => getScene(id)!.body).join('')
    expect(opening).toContain('今天吃婚前宴，明早接亲，中午才正式行礼')
    expect(getScene('p01b')!.body).toContain('市局支队长傅铮')
    const decision = getScene('p01c')!
    const target = getScene('pw01a')!
    const actions = new Set<string>()
    for (let seed = 0; seed < 48; seed++) for (const { option } of choiceOffers(decision, seed, {})) {
      const state = choose(createInitialState(decision.id, seed), decision, option)
      const body = resolveSceneBody(getScene(option.next)!, state.flags, state.history[0])
      actions.add(option.label)
      expect(body).toContain('傅铮')
      expect(body).toContain('后天上午九点')
      expect(body).toMatch(/不是急事|没有临时任务/)
      expect(body).toContain('不用走')
      expect(body).toMatch(/刚才的话还算数|空椅的事还没说完/)
      expect(body).toContain('空椅')
      if (!option.effects.flags?.includes('F_OPENING_PAPER')) {
        expect(option.consequence).toMatch(/按掉来电|静音/)
        expect(body).toContain('回拨市局')
      } else expect(body).not.toContain('回拨市局')
      expect(body).toContain('孟小禾')
      expect(body).toContain('北园中学')
      expect(body).toMatch(/旧照片|旧的照片|照片背面/)
      expect(body).not.toContain('没有在这一刻说姓名')
    }
    expect(actions.size).toBe(5)
    expect(target.title).toBe('刚才的话还算数')
    expect(target.body).not.toContain('今天是女方家办的婚前宴')
  })

  it('伴郎深夜离席后先过夜、接亲、午宴与寻找，再进入次日下午的现场', () => {
    const scenes = openingChapters.find(({ chapter }) => chapter === 'prologue')!.scenes
    const ids = scenes.map(({ id }) => id)
    const departure = ids.indexOf('p03c')
    const discovery = ids.indexOf('p06a')
    for (const id of ['pw05a', 'pw05b', 'pw06a', 'p04a', 'p04b', 'p04c']) {
      expect(ids.indexOf(id), id).toBeGreaterThan(departure)
      expect(ids.indexOf(id), id).toBeLessThan(discovery)
    }
    expect(ids.indexOf('pw04c')).toBeLessThan(departure)
    expect(getScene('p03c')!.timeOfDay).toBe('婚礼前夜 · 23:42')
    expect(getScene('pw06a')!.timeOfDay).toBe('婚礼当日 · 08:10')
    expect(getScene('p05a')!.timeOfDay).toBe('婚礼当日 · 15:10')
    expect(getScene('p05a')!.body).toContain('十五个多小时')
    expect(getScene('pw05b')!.body).toContain('凌晨一点二十分')
    expect(getScene('pw06a')!.body).toContain('儿子整夜未归')
    expect(getScene('p04a')!.body).toContain('午宴也没等到人')
    expect(getScene('c0105a')!.body).toContain('23:42')
    expect(getScene('c0109b')!.body).toContain('前夜二十三点四十二分')
    expect(getScene('c0101a')!.body).not.toContain('不到十二小时')
    expect(getSceneBaseId('p06a_B')).toBe('p06a')
  })

  it('三项状态在婚宴分段介绍，先总说结局，再解释线索、关系和危险', () => {
    const ids = ['p01c', 'p04c', 'pw01c', 'pw04c', 'pw05c']
    const guides = ids.map((id) => getScene(id)!.guide!)
    for (const guide of guides) {
      expect(guide.title).toBeTruthy()
      expect(guide.body).toContain('结局')
    }
    expect(guides[0].body).toContain('线索、关系、危险')
    expect(guides[1].body).toContain('核对不同来源')
    expect(guides[2].body).toContain('信任与线索')
    expect(guides[3].body).toContain('危险累积过高会导向坏结局')
    expect(guides[4].body).toContain('关键事实与记忆')
    for (const id of ids) expect(getScene(id)!.options).toHaveLength(3)
  })

  it('进入现场前先认识刑警和婚宴三人，章末的朋友身份不混作无名死者的确认', () => {
    const introduction = ['p01a', 'p01b', 'p01c'].map((id) => getScene(id)!.body).join('')
    for (const name of ['江嘉', '叶小满', '杜衡', '马宏图']) expect(introduction).toContain(name)
    expect(introduction).toMatch(/江队|刑警|市局/)
    expect(getScene('p07c')!.body).toMatch(/六岁[\s\S]*嘉兴/)
    expect(getScene('p05a')!.body).toMatch(/技侦陆晚/)
    expect(getScene('p04c')!.body).toContain('查监控和通信的陆晚')
    expect(getScene('p06c')!.body).toMatch(/顾淮.*法医/)
    expect(getScene('p06d')!.body).toMatch(/贺川.*痕检/)
    expect(getScene('c0106b')!.body).toMatch(/战远.*特勤队员/)
    expect(getScene('school01a')!.body).toMatch(/闻茉.*检验员/)
    expect(getScene('handoff01a')!.body).toContain('孟小禾')
    expect(getScene('handoff01b')!.body).toContain('袁衷')
    expect(getScene('handoff01b')!.body).toContain('正式结果还没回来')
  })

  it('序章止于首次现场交接，案件与私人悬念不被后续问询拖长', () => {
    const chapter = openingChapters[0]
    const scenes = chapter.scenes.filter(({ inherits }) => !inherits)
    expect(scenes).toHaveLength(42)
    expect(scenes.filter(({ options }) => options)).toHaveLength(14)
    expect(scenes.findIndex(({ id }) => id === 'p06a')).toBe(24)
    expect(scenes.at(-1)!.id).toBe('p09c')
    for (const id of ['p03d', 'p02a', 'p10a', 'p12a', 'p14b', 'p16c']) expect(getScene(id)!.chapter).toBe('ch01')
    for (const option of getScene('p09c')!.options!) {
      expect(option.next).toBe('c0101a')
      const state = choose(createInitialState('p09c'), getScene('p09c')!, option)
      const body = resolveSceneBody(getScene(option.next)!, state.flags, state.history[0])
      expect(body).toContain('桶里是马宏图')
      expect(body).toContain('树上不是他的')
      expect(body).not.toContain('再接明早的检验回执')
    }
  })

  it('选择后果、正文和下一幕连读不重放完整长句，记忆先经历再入档', () => {
    for (const scene of openingChapters[0].scenes.filter(({ options }) => options)) {
      for (let seed = 0; seed < 16; seed++) for (const { option } of choiceOffers(scene, seed, { F_WEDDING_BLANK_CARD: true })) {
        const state = choose(createInitialState(scene.id, seed), scene, option)
        const next = getScene(option.next)!
        const text = [resolveSceneBody(next, state.flags, state.history[0]), resolveSceneBody(getScene(next.next!)!, state.flags)].join('\n\n')
        const sentences = text.split(/[。！？\n]/).map((part) => part.replace(/[，、；：「」\s]/g, '')).filter((part) => part.length >= 24)
        expect(new Set(sentences).size, scene.id + '/' + option.key).toBe(sentences.length)
        if (scene.id === 'p07c') expect(text).toMatch(/枪响[\s\S]*沙漏/)
      }
    }
    expect(getScene('p09b')!.effects!.memories).toContain('M01')
    for (const id of ['pw05c', 'p03f']) expect(JSON.stringify(getScene(id))).not.toContain('找本该打来的第二通')
  })

  it('纸张仍在原处才可接近，玻璃声与拦小工只发生一次', () => {
    expect(getScene('pw04b')!.body).toContain('杜衡只好留在原处')
    expect(getScene('pw04b')!.body).not.toContain('先回到喜棚')
    const decision = getScene('pw04c')!
    const option = decision.options![1]
    const state = choose(createInitialState(decision.id), decision, option)
    const body = resolveSceneBody(getScene(option.next)!, state.flags, state.history[0])
    expect(body.match(/鞋底碾响/g)).toHaveLength(1)
    expect(body.match(/将他拦住/g)).toHaveLength(1)
    expect(option.consequence).not.toContain('玻璃')
  })

  it('帮厨留在石阶下，气味先经历再复核，树冠只揭露一次', () => {
    const before = getScene('p05b')!.body
    const decision = getScene('p05c')!.body
    expect(before).toContain('甜里发苦')
    expect(before).toContain('纱布就送到石阶下')
    expect(decision).toContain('帮厨留在下面')
    expect(decision).not.toContain('帮厨忽然攥住你的袖口')
    expect(getScene('p14c')!.body).toContain('昨天在现场闻到的气味')
    expect(getScene('p06e')!.body).toContain('皮肤')
    expect(getScene('p06f')!.body.startsWith('灯架停住')).toBe(true)
    for (const id of ['p05c', 'pw04c', 'pw05c']) expect(getScene(id)!.body).not.toMatch(/没有倒数的钟|眼下没人失去意识|也没有危险现场/)
  })
})
