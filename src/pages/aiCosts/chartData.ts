import { API_AREAS, AREA_COLORS, AREA_NAMES, AREAS, type Area, type AreaCosts, type MonthView } from '../../../shared/aiCosts.ts';

// Numbers for the charts of AI costs (charts.tsx).

export const usedAreas = (points: { costs: AreaCosts }[]) => AREAS.filter((a) => points.some((p) => p.costs[a] > 0));

interface FlowNode {
  id: string;
  name: string;
  usd: number;
  color: string;
  area: Area;
}

/** The parts the flow shows: every API area, and the dearest tools (the small ones together). */
function flowNodes(view: MonthView): FlowNode[][] {
  const api = view.areas.filter((a) => API_AREAS.includes(a.area) && a.spent > 0).map((a): FlowNode => ({ id: a.area, name: AREA_NAMES[a.area], usd: a.spent, color: AREA_COLORS[a.area], area: a.area }));
  const tools = (['subscriptions', 'infrastructure'] as const).map((area) => {
    const items = view.areas.find((a) => a.area === area)!.items.filter((i) => i.usd > 0);
    const top = items.slice(0, items.length > 5 ? 4 : 5);
    const rest = items.slice(top.length);
    const node = (id: string, name: string, usd_: number): FlowNode => ({ id, name, usd: usd_, color: AREA_COLORS[area], area });
    return [...top.map((i) => node(i.id, i.name, i.usd)), ...(rest.length ? [node(`rest:${area}`, `${rest.length} more`, rest.reduce((t, i) => t + i.usd, 0))] : [])];
  });
  return [api.sort((a, b) => b.usd - a.usd), ...tools].filter((group) => group.length);
}

const groupName = (area: Area) => (area === 'subscriptions' || area === 'infrastructure' ? AREA_NAMES[area] : 'Claude API');

/** A group of the flow (the Claude API, subscriptions, infrastructure) with the place of its streams. */
interface FlowGroup {
  name: string;
  color: string;
  sum: number;
  height: number;
  /** Top of the group on the left (the month's total) and in the middle. */
  start: number;
  midY: number;
  links: (FlowNode & { h: number; from: number; y: number; mid: number })[];
}

const GAP = 10;
const GROUP_GAP = 26;
/** Room for a label, also beside a stream thinner than this. */
const LABEL_ROOM = 14;

/** Places the streams; `size` is the height of the whole month. A thin stream keeps its width and only gets more room. */
export function layoutFlow(view: MonthView, size: number): { groups: FlowGroup[]; total: number; height: number; startTop: number; startHeight: number } {
  const nodes = flowNodes(view);
  const total = nodes.flat().reduce((t, n) => t + n.usd, 0);
  const scale = total ? size / total : 0;
  const room = (n: FlowNode) => Math.max(n.usd * scale, LABEL_ROOM) + GAP;
  const height = nodes.length * GROUP_GAP + nodes.flat().reduce((t, n) => t + room(n), 0);
  const startTop = (height - size) / 2;
  const groups: FlowGroup[] = [];
  let y = GROUP_GAP - 4;
  let start = startTop;
  for (const group of nodes) {
    const sum = group.reduce((t, n) => t + n.usd, 0);
    const block = group.reduce((t, n) => t + room(n), 0) - GAP;
    const midY = y + (block - sum * scale) / 2;
    let from = midY;
    const links: FlowGroup['links'] = [];
    for (const n of group) {
      const h = n.usd * scale;
      const mid = y + (room(n) - GAP) / 2;
      links.push({ ...n, h, from, y: mid - h / 2, mid });
      from += h;
      y += room(n);
    }
    groups.push({ name: groupName(group[0].area), color: API_AREAS.includes(group[0].area) ? '#64748b' : group[0].color, sum, height: sum * scale, start, midY, links });
    start += sum * scale;
    y += GROUP_GAP;
  }
  return { groups, total, height, startTop, startHeight: size };
}
