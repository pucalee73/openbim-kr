// 클로드가 부른 도구를 이 탭의 모델에서 실행한다. 모델을 바꾸는 것은 모두 등록된 명령으로만.
import { squareMeters } from '../../commands/rooms';
import { areaRule, areaTable } from '../../model/floorArea';
import { Rooms } from '../../model/room';
import { reasonText } from '../room/areaDialog';
import { describePart, PlanError, roomAreas } from '../../model/roomPlan';
import type { ProposalArea } from '../room/roomProposals';
import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import { dimensionLayout, viewScale } from '../../model/dimension';
import * as THREE from 'three';
import { t, tf } from '../../i18n';
import { CAPTURE_VIEWS, toolList, toolName, type CaptureView, type ToolDef, type ToolResult } from '../../mcp/tools';
import { takeForClaude, updatesNow } from '../../manual/updates';
import { updateDate, type ManualSection, type Update } from '../../manual/types';
import { findNotes, NOTE_CATEGORIES } from '../../knowledge';
import { mergeResults } from '../../geometry/kernel';
import { defaultPart } from '../../model/family';
import { elementPart, elementParts, prismForms } from '../../model/forms';
import { isLayered } from '../../model/floor';
import type { GlobalId } from '../../model/globalId';
import type { Element } from '../../model/types';
import type { App } from '../app';

type Args = Readonly<Record<string, unknown>>;

const text = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });
const fail = (value: unknown): ToolResult => ({ ...text(value), isError: true });
const news = (u: Update) => ({ date: updateDate(u), title: u.title, items: u.items, manual: u.see });
const mm = (v: number) => Math.round(v * 100) / 100;

export class ToolHost {
  readonly tools: readonly ToolDef[];
  private readonly commands: ReadonlyMap<string, string>;

  constructor(private readonly app: App) {
    const list = app.executor.commands.list().filter((c) => !c.internal);
    this.tools = toolList(list);
    this.commands = new Map(list.map((c) => [toolName(c.name), c.name]));
  }

  async call(name: string, args: Args): Promise<ToolResult> {
    try {
      const command = this.commands.get(name);
      if (command) return await this.run(command, args);
      switch (name) {
        case 'model_overview':
          return text(await this.overview(Number(args.offset ?? 0), Number(args.limit ?? 100)));
        case 'element_get':
          return await this.elements(args);
        case 'view_capture':
          return await this.capture(args);
        case 'region_get':
          return await this.regionGet();
        case 'knowledge_notes':
          return text(findNotes(String(args.query ?? ''), NOTE_CATEGORIES.find((c) => c === args.category) ?? null));
        case 'manual_read':
          return text(await this.manual(args));
        case 'updates_list':
          return text({ updates: updatesNow().slice(0, Number(args.limit ?? 5)).map(news), total: updatesNow().length });
        case 'room_candidates':
          return this.roomCandidates(args);
        case 'area_table':
          return text(this.areas());
        case 'room_propose':
          return this.roomPropose(args);
        case 'selection_set':
          return this.select(args);
        case 'history_undo':
        case 'history_redo':
          return this.history(name === 'history_undo');
        default:
          return fail(`없는 도구: ${name}`);
      }
    } catch (e) {
      console.error('클로드 도구 실패', name, e);
      return fail(`프로그램 오류: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** 사용법: 맞는 것이 많으면 앞의 몇 개만 온전히 */
  private async manual(args: Args) {
    const { findManual, manualNow } = await import('../../manual');
    const toc = (l: readonly ManualSection[]) => l.map((s) => ({ id: s.id, title: s.title }));
    if (args.id) return manualNow().find((s) => s.id === args.id) ?? { error: '없는 id', contents: toc(manualNow()) };
    const query = String(args.query ?? '').trim();
    if (!query) return { contents: toc(manualNow()) };
    const found = findManual(query);
    if (!found.length) return { found: 0, note: '맞는 것이 없음. 다른 낱말로 찾거나 목차에서 골라 id로 읽을 것', contents: toc(manualNow()) };
    return { found: found.length, sections: found.slice(0, 4), ...(found.length > 4 ? { more: toc(found.slice(4)) } : {}) };
  }

  /** 사용자가 편집 중이면 모델을 바꾸지 않는다 (편집 세션이 옛 값을 덮어쓰게 됨) */
  private busy(): ToolResult | null {
    const a = this.app;
    return a.sketch || a.inPlace || a.op || a.familyEditor?.isOpen ? fail('사용자가 편집 중이라 모델을 바꿀 수 없음. 편집을 완료하거나 취소해 달라고 할 것') : null;
  }

  private async run(command: string, args: Args): Promise<ToolResult> {
    const busy = this.busy();
    if (busy) return busy;
    const r = this.app.executor.execute<{ elementId?: GlobalId; elementIds?: GlobalId[] } | null>({ command, args });
    if (!r.ok) return fail(r);
    this.app.toast(tf('link.toast.done', { name: this.app.store.undoLabel ?? command }));
    const ids = r.result?.elementIds ?? (r.result?.elementId ? [r.result.elementId] : []);
    // 만든·고친 요소의 크기를 함께 돌려줘 의도와 비교할 수 있게
    const elements = await this.describeAll(ids.slice(0, 20));
    return text({ ok: true, result: r.result, ...(elements.length ? { elements } : {}) });
  }

  private history(undo: boolean): ToolResult {
    const busy = this.busy();
    if (busy) return busy;
    const label = undo ? this.app.store.undoLabel : null;
    const ok = undo ? this.app.store.undo() : this.app.store.redo();
    if (!ok) return fail(undo ? '실행 취소할 것이 없음' : '다시 실행할 것이 없음');
    this.app.toast(t(undo ? 'link.toast.undo' : 'link.toast.redo'));
    return text({ ok: true, ...(label ? { undone: label } : {}) });
  }

  private areas(): object {
    const { store } = this.app;
    const table = areaTable(store.query(), store.registry);
    return {
      unit: 'm²',
      total: squareMeters(table.counted),
      excluded: squareMeters(table.excluded),
      checks: table.checks,
      levels: table.levels.map((l) => ({
        levelId: l.level.id, name: l.level.name, floorArea: squareMeters(l.counted), excluded: squareMeters(l.excluded), ...(l.line ? { areaLine: l.line } : {}), ...(l.loose ? { looseArea: squareMeters(l.loose) } : {}),
        rooms: l.rows.map((r) => ({ id: r.room.id, name: r.room.name, ...(r.room.number ? { number: r.room.number } : {}), use: r.room.use ?? 'room', legalArea: squareMeters(r.area), ...(r.auto === undefined ? {} : { automaticArea: squareMeters(r.auto) }), counted: r.counted, reason: reasonText(r), basis: areaRule(r.room.use ?? 'room').basis, ...(r.room.floorArea ? { chosen: r.room.floorArea } : {}), ...(r.check ? { check: r.check } : {}) })),
        withoutRoom: l.unassigned.map((u) => ({ at: u.at.map(Math.round), legalArea: squareMeters(u.area) })),
      })),
    };
  }

  private roomCandidates(args: Args): ToolResult {
    const q = this.app.store.query();
    const level = q.get(String(args.levelId ?? ''), 'level');
    if (!level) return fail('없는 레벨. model_overview의 levels에서 id를 고를 것');
    const areas = roomAreas(Rooms.of(q, this.app.store.registry), this.app.store.registry, level.id);
    return text({
      level: level.name,
      units: 'legalArea·netArea·netAreas·floorFinishes의 amount = m², wallFinishes의 amount = 벽을 따라 잰 길이 mm, 좌표 = mm',
      areas,
      ...(areas.length ? {} : { note: '벽으로 둘러싸인 자리가 없음' }),
    });
  }

  private checkPlan: ValidateFunction | null = null;
  private roomPropose(args: Args): ToolResult {
    this.checkPlan ??= new Ajv2020({ allErrors: true }).compile(this.tools.find((x) => x.name === 'room_propose')!.inputSchema);
    if (!this.checkPlan(args)) return fail({ error: '인자가 맞지 않음', details: this.checkPlan.errors?.map((e) => `${e.instancePath} ${e.message}`) });
    const { levelId, areas } = args as unknown as { levelId: GlobalId; areas: ProposalArea[] };
    if (!this.app.store.query().get(levelId, 'level')) return fail('없는 레벨. model_overview의 levels에서 id를 고를 것');
    try {
      const made = this.app.propose(levelId, areas);
      const registry = this.app.store.registry;
      const rooms = Rooms.of(this.app.store.query(), registry);
      return text({
        ok: true,
        note: '화면에 점선으로 보였을 뿐 모델은 그대로임. 사용자가 안을 고르고 [이대로 만들기]를 눌러야 실이 생김. 어떤 안을 왜 냈는지 짧게 말하고 골라 달라고 할 것',
        proposals: made.map((p) => ({ at: p.at, options: p.options.map((o) => ({ title: o.title, splits: o.splits, rooms: o.rooms.map((r) => ({ name: r.name, ...((d) => ({ at: d.at, legalArea: d.legalArea, netArea: d.netArea }))(describePart(rooms, registry, r.space)) })) })) })),
      });
    } catch (e) {
      if (e instanceof PlanError) return fail({ error: e.code, message: e.message, ...(e.parts ? { parts: e.parts } : {}), note: '아무 제안도 보이지 않았음. 고쳐서 전부 다시 낼 것' });
      throw e;
    }
  }

  private find(ids: unknown): { found: Element[]; missing: string[] } {
    const q = this.app.store.query();
    const found: Element[] = [];
    const missing: string[] = [];
    for (const id of Array.isArray(ids) ? ids.map(String) : []) {
      const el = q.get(id, 'element');
      if (el) found.push(el);
      else missing.push(id);
    }
    return { found, missing };
  }

  private async describeAll(ids: readonly GlobalId[]) {
    return Promise.all(this.find(ids).found.map((el) => this.describe(el)));
  }

  /** 요소 요약: 절대 좌표의 범위 상자와 체적은 형상 커널 결과 */
  private async describe(el: Element) {
    const q = this.app.store.query();
    const registry = this.app.store.registry;
    const baseZ = q.baseZ(el, registry);
    const base = { id: el.id, name: el.name, recipe: el.recipe.kind, ...(isLayered(el) ? {} : { part: el.recipe.kind === 'family' ? defaultPart(q.get(q.typeOf(el.id)?.family ?? ('' as GlobalId), 'family')?.category ?? 'generic') : elementPart(el, registry) }), levelId: q.levelOf(el.id)?.id };
    try {
      const parts = elementParts(el, registry, q);
      const rs = await Promise.all(parts.map((p) => prismForms(p.forms) ?? this.app.kernel.build({ forms: p.forms })));
      const r = mergeResults(rs);
      const m3 = (v: number) => Math.round(v / 1e3) / 1e6;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      r.positions.forEach((v, i) => {
        const a = i % 3;
        lo[a] = Math.min(lo[a]!, v);
        hi[a] = Math.max(hi[a]!, v);
      });
      const at = (p: number[]) => [mm(p[0]!), mm(p[1]!), mm(p[2]! + baseZ)];
      return {
        ...base,
        ...(r.positions.length ? { bbox: { min: at(lo), max: at(hi) } } : {}),
        volumeM3: m3(r.volume),
        ...(parts.length > 1 ? { volumes: parts.map((p, i) => ({ part: p.part, material: p.material ? q.get(p.material, 'material')?.name : null, m3: m3(rs[i]!.volume) })) } : {}),
        ...(r.solids !== 1 && !isLayered(el) ? { separateSolids: r.solids } : {}),
        ...(r.valid ? {} : { warning: '형상이 스스로 교차함. 단면을 줄이거나 경로를 고칠 것' }),
      };
    } catch {
      return { ...base, warning: '형상을 만들 수 없음' };
    }
  }

  private async overview(offset: number, limit: number) {
    const { app } = this;
    const q = app.store.query();
    const all = q.all('element');
    const fresh = takeForClaude();
    return {
      ...(fresh.length ? { whatsNew: { note: '사용자에게 아직 알리지 않은 업데이트. 답에 한두 문장으로 알려 줄 것. 자세한 쓰는 법은 manual_read', updates: fresh.slice(0, 5).map(news), ...(fresh.length > 5 ? { more: fresh.length - 5 } : {}) } } : {}),
      project: q.project().name,
      unit: 'mm',
      levels: q.levels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation })),
      site: (({ kind: _k, id: _i, name: _n, ifcClass: _c, ...x }) => ({ ...x, ...(x.setback ? { overSetback: app.siteOver } : {}) }))(q.all('site')[0]!),
      types: q.all('type').map((x) => ({ id: x.id, name: x.name, ...(x.family ? { family: q.get(x.family, 'family')?.name, category: q.get(x.family, 'family')?.category, values: x.values ?? {} } : {}), ...(x.layers ? { [x.ifcClass === 'IfcSlabType' ? 'floorLayers' : 'wallLayers']: x.layers } : {}) })),
      families: q.families().map((f) => ({ id: f.id, name: f.name, category: f.category, params: f.params, types: q.familyTypes(f.id).map((x) => x.id) })),
      materials: q.materials().map((m) => ({ id: m.id, name: m.name, cutWeight: m.cutWeight, ...(m.transparency ? { transparency: m.transparency } : {}), ...(m.color ? { color: m.color } : {}), ...(m.hatch ? { hatch: m.hatch } : {}) })),
      finishes: q.finishes().map((f) => ({ id: f.id, name: f.name, color: f.color })),
      customParts: q.all('part').map((p) => ({ id: p.id, name: p.name })),
      defaultMaterials: q.project().defaultMaterials ?? {},
      refPlanes: q.refPlanes().map((r) => ({ id: r.id, name: r.name, line: r.line, dir: r.dir })),
      links: q.underlays().map((u) => ({ id: u.id, name: u.name, fileName: u.fileName, status: app.underlayStatus(u.id), levelId: u.levelId, origin: u.origin, angle: u.angle, unit: u.unit, pinned: !!u.pinned, ...(u.part ? { part: u.part } : {}), ...(u.layerParts ? { layerParts: u.layerParts } : {}) })),
      views: q.views().map((v) => ({ id: v.id, name: v.name, viewType: v.viewType, ...(v.viewType === '3d' ? {} : { scale: viewScale(v) }), ...(v.viewType === '3d' && v.camera ? { camera: v.camera } : {}), ...(v.id === app.activeView()?.id ? { open: true } : {}) })),
      dimensionTypes: q.dimensionTypes().map(({ kind: _k, ...x }) => x),
      dimensions: q.all('dimension').map((d) => ({ id: d.id, viewId: d.viewId, values: dimensionLayout(d, q, app.store.registry)?.values ?? null })),
      rooms: q.levels().flatMap((l) => q.roomsOn(l.id).map((r) => ((s) => ({ id: r.id, levelId: l.id, name: r.name, ...(r.number ? { number: r.number } : {}), use: r.use ?? 'room', habitable: !!r.habitable, at: r.at, netArea: s && squareMeters(s.net), legalArea: s && squareMeters(s.legal) }))(Rooms.of(q, app.store.registry).of(r)))),
      roomLines: q.all('roomLine').map((l) => ({ id: l.id, levelId: l.levelId, line: Rooms.of(q, app.store.registry).lineOf(l) })),
      elementCount: all.length,
      elements: await Promise.all(all.slice(offset, offset + limit).map((el) => this.describe(el))),
      selection: app.selection,
      hasRegion: (app.familyEditor?.isOpen ? app.familyEditor.tools : app).region.has,
      userIsEditing: !!(app.sketch || app.inPlace || app.op || app.familyEditor?.isOpen),
    };
  }

  private async elements(args: Args): Promise<ToolResult> {
    const { found, missing } = this.find(args.ids);
    if (!found.length) return fail(`없는 요소: ${missing.join(', ')}`);
    const q = this.app.store.query();
    const list = await Promise.all(found.map(async (el) => ({ ...(await this.describe(el)), recipe: el.recipe, params: el.params, typeId: q.typeOf(el.id)?.id, ...(q.relatingOf('hosts', el.id)[0] ? { hostId: q.relatingOf('hosts', el.id)[0] } : {}), ...(q.relatedOf('hosts', el.id).length ? { openings: q.relatedOf('hosts', el.id) } : {}) })));
    return text({ elements: list, ...(missing.length ? { missing } : {}) });
  }

  private select(args: Args): ToolResult {
    if (this.app.sketch || this.app.inPlace || this.app.op) return fail('사용자가 편집 중이라 선택을 바꿀 수 없음');
    const { found, missing } = this.find(args.ids);
    this.app.setSelection(found.map((e) => e.id));
    return text({ selected: found.length, ...(missing.length ? { missing } : {}) });
  }

  private async regionGet(): Promise<ToolResult> {
    // 패밀리 편집기가 열려 있으면 거기에 그린 것
    const tools = this.app.familyEditor?.isOpen ? this.app.familyEditor.tools : null;
    const ready = await (tools ?? this.app).whenDrawn(20_000);
    const r = (tools ?? this.app).region.current();
    if (!r) return fail('그려 둔 영역이 없음. 화면 아래 막대의 [영역 묻기]를 눌러 물어볼 곳에 사각형을 그려 달라고 할 것');
    const note = { same: null, redrawn: '그린 뒤 모델이 바뀌어 같은 자리를 지금 모델로 다시 그림', old: '그린 뒤 모델이 바뀌었는데 다른 뷰가 열려 있거나 창 크기가 달라져 옛 그림과 목록임' }[r.state];
    return {
      content: [
        { type: 'text', text: JSON.stringify({ memo: r.memo || null, unit: 'mm', ...r.data, ...(tools ? { editing: '패밀리 편집기에서 고치는 중인 임시 문서. elements의 id는 미리보기용이라 다른 도구에 쓸 수 없고, 편집기가 열려 있는 동안에는 도구로 고칠 수 없음. 파라미터나 형상의 칸에 넣을 값을 알려 주거나, [완료]를 누른 뒤 family_save로 고칠 것' } : {}), images: ['화면 전체 (빨간 사각형이 그 영역)', '영역 확대'], ...(note ? { note } : {}), ...(ready ? {} : { warning: '일부 형상이 아직 계산 중이라 빠졌을 수 있음' }) }) },
        { type: 'image', data: r.whole, mimeType: 'image/png' },
        { type: 'image', data: r.zoom, mimeType: 'image/png' },
      ],
    };
  }

  private async capture(args: Args): Promise<ToolResult> {
    const view = (args.view ?? 'iso') as CaptureView;
    if (!CAPTURE_VIEWS.includes(view)) return fail(`view는 ${CAPTURE_VIEWS.join(', ')} 중 하나`);
    const tools = this.app.familyEditor?.isOpen && !args.ids ? this.app.familyEditor.tools : null;
    if (tools) {
      const ready = await tools.whenDrawn(20_000);
      return { content: [{ type: 'image', data: tools.capture(view), mimeType: 'image/png' }, { type: 'text', text: `패밀리 편집기의 화면${ready ? '' : '. 일부 형상이 아직 계산 중이라 빠졌을 수 있음'}` }] };
    }
    let box: THREE.Box3 | null = null;
    if (args.ids) {
      box = new THREE.Box3();
      for (const e of await this.describeAll(args.ids as GlobalId[])) {
        if ('bbox' in e && e.bbox) box.expandByPoint(new THREE.Vector3(...(e.bbox.min as [number, number, number]))).expandByPoint(new THREE.Vector3(...(e.bbox.max as [number, number, number])));
      }
      if (box.isEmpty()) return fail('ids에 화면에 보일 요소가 없음');
    }
    const ready = await this.app.whenDrawn(20_000);
    const data = this.app.capture(view, box);
    return {
      content: [
        { type: 'image', data, mimeType: 'image/png' },
        ...(ready ? [] : [{ type: 'text' as const, text: '일부 형상이 아직 계산 중이라 빠졌을 수 있음' }]),
      ],
    };
  }
}
