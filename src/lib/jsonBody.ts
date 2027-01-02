// JEE NEXUS — request JSON body parsing with a consistent 400.
//
// Before this helper, ~30 routes did a bare `await req.json()`: a malformed
// (or empty) body threw a raw SyntaxError that jsonError mapped to 500,
// while other routes swallowed the same error into `{}` and proceeded with
// defaults. Now every route parses through here:
//   - malformed JSON            -> MalformedJsonError (jsonError -> 400)
//   - valid JSON, not an object -> MalformedJsonError (routes all expect
//                                  an object; `body.foo` on a string/number
//                                  used to be another 500 path)
//   - empty body                -> MalformedJsonError, unless the route
//                                  opts into allowEmpty (the routes that
//                                  previously defaulted via `.catch(() => ({}))`
//                                  and treat every field as optional)

export class MalformedJsonError extends Error {
  constructor(message = 'Request body must be valid JSON') {
    super(message)
    this.name = 'MalformedJsonError'
  }
}

export async function readJsonBody<T = any>(
  req: { text(): Promise<string> },
  opts?: { allowEmpty?: boolean }
): Promise<T> {
  const text = await req.text()
  if (!text.trim()) {
    if (opts?.allowEmpty) return {} as T
    throw new MalformedJsonError('Request body must be valid JSON')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new MalformedJsonError('Request body must be valid JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MalformedJsonError('Request body must be a JSON object')
  }
  return parsed as T
}
