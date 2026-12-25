type Resp = { data: unknown; error: { message: string } | null };
type Ok<R> = Extract<R, { error: null }> extends never ? R : Extract<R, { error: null }>;

/**
 * Unwraps a Supabase response, throwing on error. The result keeps the success
 * branch's type: a row for .single(), row | null for .maybeSingle().
 */
export async function must<R extends Resp>(p: PromiseLike<R>): Promise<Ok<R> extends { data: infer D } ? D : never> {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as never;
}
