const FIGMA_HOSTS = new Set(['www.figma.com', 'figma.com'])

export type FigmaFrameReference = { url: string; fileKey: string; nodeId: string }

export function parseFigmaFrameUrl(input: string): FigmaFrameReference {
  let url: URL
  try { url = new URL(input) } catch { throw new Error('Invalid Figma frame URL.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !FIGMA_HOSTS.has(url.hostname.toLowerCase())) throw new Error('Only official HTTPS Figma URLs are supported.')
  const match = url.pathname.match(/^\/design\/([A-Za-z0-9]+)\/[^/]+(?:\/|$)/) ?? url.pathname.match(/^\/file\/([A-Za-z0-9]+)(?:\/|$)/)
  const nodeId = url.searchParams.get('node-id')?.replace(':', '-')
  if (!match || !nodeId || url.searchParams.has('token')) throw new Error('A Figma design URL with node-id is required.')
  if (!/^\d+-\d+$/.test(nodeId)) throw new Error('Invalid Figma node-id.')
  return { url: `https://${url.hostname}${url.pathname}?node-id=${encodeURIComponent(nodeId)}`, fileKey: match[1], nodeId }
}
