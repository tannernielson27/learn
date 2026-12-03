/**
 * A permissive in-memory stand-in for a Supabase client, for the account export's tests only.
 *
 * "Permissive" on purpose: it applies no RLS, so every row of every table answers any read. What
 * an export holds is then decided by which tables and columns the export's own code asks for,
 * which is what the tests pin down. A plain column list is projected column by column; a select
 * with an embedded relation (`items (...)`) returns whole stored rows, the widest answer there is.
 *
 * Functions (`rpc`) answer from `rpcs`, by name, from what the test stored for them.
 */

export type Row = Record<string, unknown>;

export interface FakeSupabaseData {
  tables?: Record<string, Row[]>;
  rpcs?: Record<string, (args: Record<string, unknown> | undefined) => unknown>;
  /** Tables or functions whose every read answers with an error. */
  failing?: string[];
}

export interface FakeSupabase {
  client: never;
  /** Every table read, in order. */
  tablesRead: string[];
  /** Every function called, in order. */
  rpcsCalled: string[];
}

type Filter = (row: Row) => boolean;

function project(row: Row, columns: string): Row {
  if (columns.includes("(") || columns.trim() === "*") return row;
  const names = columns.split(",").map((name) => name.trim());
  return Object.fromEntries(names.map((name) => [name, row[name] ?? null]));
}

export function fakeSupabase(data: FakeSupabaseData = {}): FakeSupabase {
  const tablesRead: string[] = [];
  const rpcsCalled: string[] = [];
  const failing = new Set(data.failing ?? []);
  const fail = { data: null, error: { code: "XX000", message: "failed" } };

  function from(table: string) {
    tablesRead.push(table);
    const filters: Filter[] = [];
    let columns = "*";
    let range: [number, number] | null = null;
    const answer = () => {
      if (failing.has(table)) return fail;
      const rows = (data.tables?.[table] ?? []).filter((row) => filters.every((f) => f(row)));
      const ranged = range ? rows.slice(range[0], range[1] + 1) : rows;
      return { data: ranged.map((row) => project(row, columns)), error: null };
    };
    const chain = {
      select(selected: string) {
        columns = selected;
        return chain;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return chain;
      },
      in(column: string, values: readonly unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      order() {
        return chain;
      },
      range(start: number, end: number) {
        range = [start, end];
        return chain;
      },
      async maybeSingle() {
        const result = answer();
        if (result.error) return result;
        return { data: result.data?.[0] ?? null, error: null };
      },
      then<T>(resolve: (value: ReturnType<typeof answer>) => T, reject?: (reason: unknown) => T) {
        return Promise.resolve(answer()).then(resolve, reject);
      },
    };
    return chain;
  }

  async function rpc(name: string, args?: Record<string, unknown>) {
    rpcsCalled.push(name);
    if (failing.has(name)) return fail;
    const handler = data.rpcs?.[name];
    return { data: handler ? handler(args) : [], error: null };
  }

  return { client: { from, rpc } as never, tablesRead, rpcsCalled };
}
