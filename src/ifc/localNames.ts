// IFC로 내보낼 때 프로그램이 지은 이름을 화면 언어로 옮긴다. 모델은 그대로 두고 내보내는 사본에만 (결정사항 2026-12-28 (5))
import { lang, shown } from '../i18n';
import type { Entity, FamilyDef, ModelDoc } from '../model/types';

const named = <T extends { readonly name: string }>(x: T): T => ({ ...x, name: shown(x.name) });

function familyNames<T extends FamilyDef>(f: T): T {
  return {
    ...f,
    params: f.params.map(named),
    forms: f.forms.map(named),
    ...(f.nested ? { nested: f.nested.map((n) => ({ ...named(n), typeName: shown(n.typeName), family: familyNames(named(n.family)) })) } : {}),
  };
}

export function localNames(doc: ModelDoc): ModelDoc {
  if (lang() === 'ko') return doc;
  const entities: Record<string, Entity> = {};
  for (const [id, e] of Object.entries(doc.entities)) {
    const x = 'name' in e && typeof e.name === 'string' ? ({ ...e, name: shown(e.name) } as Entity) : e;
    entities[id] = x.kind === 'family' ? familyNames(x) : x;
  }
  return { ...doc, entities };
}
