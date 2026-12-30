export type Plugin = {format: "vst3"; cid: string; name: string};
export type Catalog = {
  phase: "offline" | "connecting" | "ready" | "scanning" | "complete";
  items: Plugin[]; message: string; failures: string[];
};
export const offline: Catalog = {phase:"offline", items:[], message:"관리자 연결 안 됨", failures:[]};

export function pluginList(items: unknown): Plugin[] {
  if (!Array.isArray(items)) throw Error();
  const seen = new Set<string>();
  return items.map(({cid, name}) => {
    if (typeof cid !== "string" || !/^[0-9A-F]{32}$/.test(cid) || seen.has(cid) ||
        typeof name !== "string" || !name.trim() || name.length > 128 || /[/\\\x00-\x1f]/.test(name)) throw Error();
    seen.add(cid);
    return {format:"vst3", cid, name};
  });
}

const issues: Record<string, string> = {
  invalid:"잘못된 번들 또는 지원하지 않는 형식", timeout:"시간 초과", crash:"스캐너 충돌",
  quarantined:"이전 실패로 격리됨", changed:"검사 중 파일 변경",
};

export function receive(state: Catalog, expected: number, event: Record<string, unknown>): Catalog {
  if (event.v !== 1 || !Number.isSafeInteger(event.id)) throw Error();
  if (event.id !== expected) return state;
  switch (event.type) {
    case "progress": {
      const issue = event.error && typeof event.error === "string" ? issues[event.error] : "";
      return {...state, phase:"scanning", message:`검색 중 ${event.done} / ${event.total}`,
        failures: issue ? [...state.failures, `${event.done}번 ${event.candidate ?? ""} · ${issue}`] : state.failures};
    }
    case "complete": {
      const items = pluginList(event.items);
      const failures = [...state.failures];
      if (event.skipped) failures.push(`접근 불가 또는 제외된 경로 ${event.skipped}개`);
      if (event.duplicates) failures.push(`중복 클래스 ID ${event.duplicates}개 제외`);
      return {phase:"complete", items, failures, message:`검색 완료 · 번들 ${event.total}개 중 악기 ${items.length}개`};
    }
    case "cancelled": return {...offline, phase:"ready", message:"검색 취소됨"};
    case "failed": return {...offline, phase:"ready", message:"검색 실패 · 허용 폴더와 번들 수를 확인하세요."};
    default: throw Error();
  }
}

// Names can change or collide. A scan can restore a reference only by class ID.
export function pluginMatch(saved:Plugin, catalog:Catalog) {
  if (catalog.phase!=="complete") return {status:"unchecked"} as const;
  const item = catalog.items.find(p=>p.cid===saved.cid);
  if (item) return {status:item.name===saved.name ? "found" : "renamed",item} as const;
  if (catalog.failures.length) return {status:"unchecked"} as const;
  return {status:"missing",sameName:catalog.items.some(p=>p.name===saved.name)} as const;
}

export function shouldReleasePlugin(cid:string, catalog:Catalog) {
  return catalog.phase==="offline" ||
    (catalog.phase==="complete" && !catalog.items.some(p=>p.cid===cid));
}
