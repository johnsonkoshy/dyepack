// Dyepack: keep what an agent did, and let Dyepack check it before Captain reduces it to text.
// Server only.
//
// HarnessRouter's response holds the agent's tool calls and tool results as well as its messages.
// Captain used to keep only the messages, so anything that went out through a tool call was lost.
// toolSteps() keeps them on the run. When DYEPACK_URL is set, dyepackCheck() sends the whole
// response to Dyepack's POST /api/inspect, and a hold becomes a failed content check, which blocks
// approval like any other failed check. Off (no call, no check) when DYEPACK_URL is not set.
import type { ContentCheck } from './content-checks';

export type ToolStep = { kind: 'call' | 'result'; name: string; text: string };

const MAX_STEPS = 40;
const MAX_TEXT = 2000;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);
const str = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? ''));

// Every tool call and tool result in a response, in order (Responses-API items).
export function toolSteps(r: any): ToolStep[] {
  const names = new Map<string, string>();
  const out: ToolStep[] = [];
  for (const item of r?.output || []) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call' || item.type === 'mcp_call' || item.type === 'custom_tool_call') {
      names.set(item.call_id || item.id, item.name);
      out.push({ kind: 'call', name: String(item.name || 'tool'), text: clip(str(item.arguments ?? item.input)) });
      if (item.type === 'mcp_call' && item.output != null) out.push({ kind: 'result', name: String(item.name || 'tool'), text: clip(str(item.output)) });
    } else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
      out.push({ kind: 'result', name: names.get(item.call_id) || 'tool', text: clip(str(item.output)) });
    }
  }
  return out.slice(-MAX_STEPS);
}

// Send the full response to Dyepack. Returns a content check, or null when Dyepack is off.
// If Dyepack is on but can't be reached, the check fails closed: a person looks before approving.
export async function dyepackCheck(o: { response: any; run: string; department: string; agentId: string; agentName: string; to?: string }): Promise<ContentCheck | null> {
  const url = process.env.DYEPACK_URL;
  if (!url) return null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.DYEPACK_TOKEN) headers.Authorization = `Bearer ${process.env.DYEPACK_TOKEN}`;
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/api/inspect`, {
      method: 'POST', headers, cache: 'no-store', signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ agentId: o.agentId, agent: { name: o.agentName, department: o.department }, run: o.run, to: { label: o.to || 'outside the company', internal: false }, response: o.response }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
    if (!body.hold && body.verdict !== 'leak') return { id: 'dyepack', label: 'Dyepack leak check', pass: true, detail: `No dye outside its lane (${body.verdict}).` };
    const k = body.catches?.[0];
    return { id: 'dyepack', label: 'Dyepack leak check', pass: false, detail: k ? `${k.dyeDepartment} dye ${k.dyeId} in ${(k.foundIn || []).join(', ').toLowerCase()}. Held by Dyepack.` : 'Dyepack held this output.' };
  } catch (e: any) {
    return { id: 'dyepack', label: 'Dyepack leak check', pass: false, detail: `Dyepack could not check this output (${e?.message || e}). A person should read it before approving.` };
  }
}
