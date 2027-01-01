import { describe, expect, it } from 'vitest'
import { buildXYZCsv, type XYZAxisDefinition } from './xyzPlot'
import { canRetry, emptyAxis, makeCells, makePlan, planPayload, project, recordResult, reflectQueue,
  restoreDraft, visibleCell, type DraftAxis, type Experiment } from './xyzLab'

const defs: XYZAxisDefinition[] = [
  { id:'seed', label:'Seed', type:'integer', min:-1, max:4294967295 },
  { id:'width', label:'Width', type:'integer', min:64, max:4096 },
  { id:'prompt_sr', label:'Prompt S/R', type:'replace' },
  { id:'model', label:'Model', type:'choice', choices:['A','a, b','B'] },
]
const draft = (id: string, text: string, search = '', order?: number[]) => ({ id, text, search, order })
const config = () => [draft('width','512-768:128'), draft('prompt_sr','same, same, ""','tag'), draft('seed','0,99')]
function experiment(drafts: DraftAxis[] = config()): Experiment {
  const {axes} = makePlan(drafts,defs)
  return {requestId:'abc', backendId:'local', model:'model', family:'anima', prompt:'tag', negative:'',
    axes, cells:makeCells(axes,Array.from({length:18},(_,i) => 'job'+i))}
}

describe('XYZ 실험실', () => {
  it('retains original XYZ validation, server choices, search syntax and the cartesian cap', () => {
    const plan = makePlan(config(),defs)
    expect(plan.count).toBe(18)
    expect(planPayload(plan)).toEqual([
      {id:'width', search:'', values:['512','640','768']},
      {id:'prompt_sr', search:'tag', values:['same','same','']},
      {id:'seed', search:'', values:['0','99']},
    ])
    for (const bad of [draft('seed','1,2.5'),draft('width','129'),draft('prompt_sr','a, b'),draft('model','a, b'),draft('seed','1-257:1')])
      expect(makePlan([bad, emptyAxis(),emptyAxis()],defs).error).toBeTruthy()
    expect(makePlan([draft('seed','1-256:1'),emptyAxis(),emptyAxis()],defs).count).toBe(256)
    expect(makePlan([draft('seed','1-256:1'),draft('width','128,256'),emptyAxis()],defs).error).toContain('256')
    expect(makePlan([config()[0],config()[0],emptyAxis()],defs).error).toBeTruthy()
    expect(makePlan([draft('model','"a, b",B'),emptyAxis(),emptyAxis()],defs).count).toBe(2)
  })

  it('matches Python product order even for Y or Z alone and duplicate labels', () => {
    const run = experiment(), layout = project(run,makePlan(config(),defs))
    expect(layout.at(2,1,0).index).toBe(14)
    expect(layout.at(2,1,1).index).toBe(15)
    expect(layout.at(2,0,1).index).toBe(13)
    expect(layout.at(2,0,1).label).toBe(layout.at(2,1,1).label)
    for (const slot of [0,1,2]) {
      const axes = [emptyAxis(),emptyAxis(),emptyAxis()]
      axes[slot] = draft('seed','8, 9, 10')
      const plan = makePlan(axes,defs), grid = project(experiment(axes),plan)
      expect(planPayload(plan)).toHaveLength(1)
      expect(grid.at(slot===0?2:0,slot===1?2:0,slot===2?2:0).axes).toEqual({Seed:'10'})
    }
  })

  it('projects a reordered subset without overwriting the submitted axes or moving pins', () => {
    const run = experiment()
    const [x,y,z] = config()
    y.order = [2,1]; x.order = [2,0]
    const p = project(run,makePlan([y,x,z],defs))
    expect(p.filtered).toBe(true)
    expect(p.at(0,0,0)).toBe(run.cells[16])
    expect(p.at(1,1,1)).toBe(run.cells[3])
    expect(visibleCell(p,run.cells[12])).toBe(false)
    expect(visibleCell(p,run.cells[14])).toBe(true)
    z.text = '77'
    const old = project(run,makePlan([y,x,z],defs))
    expect(old.changed).toBe(true)
    expect(old.at(0,1,1)).toBe(run.cells[3])
    expect(makePlan(restoreDraft(run.axes),defs)).toEqual(makePlan(config(),defs))
    const subset = experiment([y,x,z])
    expect(project(subset,makePlan(restoreDraft(subset.axes),defs)).at(1,1,0)).toBe(subset.cells[3])
  })

  it('keeps success ordered, refuses stale attempts and distinguishes removals from failures', () => {
    const run = experiment()
    const event = { requestId:'abc', type:'result', index:1, ok:true, path:'second.png' }
    recordResult(run, event)
    recordResult(run, {...event, path:'late.png'})
    recordResult(run, {...event,index:0,requestId:'other'})
    recordResult(run, {...event,index:18})
    recordResult(run, {...event,index:3,attempt:1})
    recordResult(run, {...event,index:2,ok:false,cancelled:true})
    recordResult(run, {...event,index:2,path:'late-after-cancel.png'})
    reflectQueue(run,{items:[{id:'job4'},{id:'job0'}],processing_index:1})
    expect(run.cells.slice(0,5).map(c=>c.status)).toEqual(['running','done','cancelled','removed','pending'])
    expect(canRetry(run.cells[2])).toBe(true)
    expect(canRetry(run.cells[3])).toBe(false)
    recordResult(run,{...event,index:0,path:'first.png',seed:0})
    expect(run.cells[0].seed).toBe(0)
    const csv = buildXYZCsv(run.cells.filter(c=>c.path))
    expect(csv.split('\n').map(line=>line.split(',')[1])).toEqual(['path','first.png','second.png'])
    expect(csv.split('\n')[1]).toMatch(/,512,same,0$/)
    expect(run.cells.filter(c=>c.path)).toHaveLength(2)
  })
})
