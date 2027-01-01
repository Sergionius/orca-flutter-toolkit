// Network metadata an agent may read: method, host, anonymized path, status, timing and the shape
// of a JSON response. Never headers, query values, cookies, bodies or raw URIs.
export type ResponseShape = string | { [key: string]: ResponseShape } | ResponseShape[]
export type NetworkResponse =
  | { kind: 'json'; shape: ResponseShape; contentType: string | null }
  | { kind: 'empty' }
  | { kind: 'non-json'; contentType: string | null; bytes: number | null }
export type NetworkRecord = {
  method: string
  host: string
  path: string
  status: number | null
  durationMs: number | null
  response: NetworkResponse
  error: string | null
}

export type NetworkProfileRequest = {
  id?: unknown
  method?: unknown
  uri?: unknown
  startTime?: unknown
  endTime?: unknown
  request?: unknown
  response?: unknown
}

export const MAX_NETWORK_RECORDS = 50
const MAX_SHAPE_DEPTH = 4
const MAX_SHAPE_KEYS = 40
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

const record = (value: unknown): Record<string, unknown> | null => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
const short = (value: string, limit: number) => value.replace(/[\r\n].*/s, '').slice(0, limit)

/** Path segments that name an instance become `:id`; the query string is dropped entirely. */
export function anonymizePath(pathname: string): string {
  const normalized = pathname.split('?')[0].split('#')[0]
  const segments = normalized.split('/').map((segment) => {
    if (/^\d+$/.test(segment)) return ':id'
    if (/^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(segment) || /^[a-f0-9]{24,}$/i.test(segment)) return ':id'
    return /^(?:api|v\d{1,2}|users?|orders?|files?|auth|login|logout|products?|items?|search|profile|cars?|list|graphql|health|data|assets|images?|public|accounts?|settings|refresh|messages?)$/i.test(segment) || !segment ? segment : ':id'
  })
  return segments.join('/').slice(0, 240) || '/'
}

export function splitUri(uri: unknown): { host: string; path: string } {
  if (typeof uri !== 'string' || !uri) return { host: '', path: '/' }
  try {
    const url = new URL(uri)
    return { host: url.hostname.split('.').slice(-2).join('.').slice(0, 120), path: anonymizePath(url.pathname) }
  } catch {
    return { host: '', path: '/' }
  }
}

/** Types only: keys and the types of their values, arrays described by their first item. */
export function jsonShape(value: unknown, depth = 0, budget = { left: MAX_SHAPE_KEYS }): ResponseShape {
  if (value === null) return 'null'
  if (Array.isArray(value)) return value.length && depth < MAX_SHAPE_DEPTH ? [jsonShape(value[0], depth + 1, budget)] : []
  if (typeof value === 'object') {
    if (depth >= MAX_SHAPE_DEPTH) return 'object'
    const entries: [string, ResponseShape][] = []
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (--budget.left < 0) break
      const safe = /^(?:id|items|name|data|results?|status|count|total|page|errors?|messages?|type|code|title|value|users?|orders?|cars?|meta|attributes|a|b|k)$/i.test(key) ? key : `field_${entries.length}`
      entries.push([safe, jsonShape(item, depth + 1, budget)])
    }
    return Object.fromEntries(entries)
  }
  return typeof value
}

export function responseKind(body: unknown, contentType: unknown): NetworkResponse {
  const type = typeof contentType === 'string' ? contentType.match(/^(?:application\/(?:[a-z]+\+)?json|text\/(?:html|plain)|image\/(?:png|jpeg))(?:; charset=utf-8)?/i)?.[0] ?? 'other' : null
  if (body == null) return { kind: 'empty' }
  if (type && !/json/i.test(type)) {
    return { kind: 'non-json', contentType: type, bytes: typeof body === 'string' ? body.length : Array.isArray(body) ? body.length : null }
  }
  let text = ''
  if (typeof body === 'string') text = body
  else if (Array.isArray(body)) {
    try { text = new TextDecoder().decode(Uint8Array.from(body.filter((byte): byte is number => typeof byte === 'number' && byte >= 0 && byte <= 255).slice(0, 512 * 1024))) } catch { text = '' }
  }
  if (!text.trim()) return { kind: 'empty' }
  try { return { kind: 'json', shape: jsonShape(JSON.parse(text)), contentType: type } } catch {
    return { kind: 'non-json', contentType: type, bytes: text.length }
  }
}

/** One profile entry as the agent sees it. `body` is the full request's `responseBody` (bytes). */
export function sanitizeNetworkRequest(entry: NetworkProfileRequest, body: unknown = undefined): NetworkRecord | null {
  const request = record(entry.request)
  const response = record(entry.response)
  const { host, path } = splitUri(entry.uri)
  const method = typeof entry.method === 'string' && METHODS.has(entry.method.toUpperCase()) ? entry.method.toUpperCase() : 'UNKNOWN'
  const start = typeof entry.startTime === 'number' ? entry.startTime : null
  const end = typeof response?.endTime === 'number' ? response.endTime : typeof entry.endTime === 'number' ? entry.endTime : null
  const shape = responseKind(body, contentTypeOf(response?.headers))
  return {
    method,
    host,
    path,
    status: typeof response?.statusCode === 'number' ? response.statusCode : null,
    durationMs: start !== null && end !== null && end >= start ? Math.round((end - start) / 1000) : null,
    response: shape,
    error: request?.error ? 'request failed' : response?.error ? 'response failed' : shape.kind === 'non-json' && shape.contentType?.includes('json') ? 'invalid JSON' : null
  }
}

/** The content type of a profile response from its formatted headers (`{ name: [values] }`). */
export function contentTypeOf(headers: unknown): string | null {
  const map = record(headers)
  if (!map) return null
  for (const [name, values] of Object.entries(map)) {
    if (name.toLowerCase() === 'content-type') {
      const value = Array.isArray(values) ? values[0] : values
      return typeof value === 'string' ? short(value, 80) : null
    }
  }
  return null
}
