// Tiny scriptable stand-in for the supabase-js query builder, for unit tests.
// Every awaited chain becomes one recorded Call; `resolve` decides the result.
export type Call = {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  payload?: any;
  filters: [string, string, any][];
  head?: boolean;
};
type Result = { data?: any; error?: { message: string } | null; count?: number | null };

export function fakeSupabase(resolve: (c: Call) => Result | undefined) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, op: "select", filters: [] };
    const finish = () => {
      calls.push(call);
      const r = resolve(call) ?? {};
      return Promise.resolve({ data: null, error: null, count: null, ...r });
    };
    const b: any = {
      select(_cols?: string, opts?: { head?: boolean }) {
        if (call.op === "select") call.head = !!opts?.head;
        return b;
      },
      insert(p: any) { call.op = "insert"; call.payload = p; return b; },
      update(p: any) { call.op = "update"; call.payload = p; return b; },
      delete() { call.op = "delete"; return b; },
      single: finish,
      maybeSingle: finish,
      then(res: any, rej: any) { return finish().then(res, rej); },
    };
    for (const f of ["eq", "neq", "in", "not", "lt", "gt", "order", "limit"]) {
      b[f] = (...args: any[]) => { call.filters.push([f, args[0], args[1] ?? args[2]]); return b; };
    }
    return b;
  };
  return { client: { from }, calls };
}
