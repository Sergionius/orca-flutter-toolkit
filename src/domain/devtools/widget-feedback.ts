export const MAX_ANNOTATIONS = 50
export const MAX_COMMENT_LENGTH = 4000
export const MAX_MARKDOWN_LENGTH = 100_000

function clean(value: string, limit: number): string {
  return value
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\))/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim().slice(0, limit)
}
function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_[\]{}])/g, '\\$1').replace(/^([#>+-])/gm, '\\$1')
}
type FeedbackIntent = 'change' | 'question'
type FeedbackAnnotation = { intent: FeedbackIntent; widgetName: string; source: { file: string; line: number | null; column: number | null } | null; widgetPath: string[]; comment: string }
function intentLabel(intent: FeedbackIntent): string { return intent === 'change' ? 'Change' : 'Question' }
function bodyLabel(intent: FeedbackIntent): string { return intent === 'change' ? 'Request' : 'Question' }

export function validateComment(comment: string): string | null {
  const value = clean(comment, MAX_COMMENT_LENGTH)
  return value.length ? value : null
}

export function formatWidgetFeedbackMarkdown(annotations: readonly FeedbackAnnotation[]): string {
  if (!annotations.length) return ''
  const sections = annotations.map((item, index) => {
    const name = escapeMarkdown(clean(item.widgetName, 200) || 'Widget')
    const source = item.source && item.source.file && !item.source.file.startsWith('/') && !item.source.file.split('/').includes('..')
      ? `${item.source.file}${item.source.line == null ? '' : `:${item.source.line}`}${item.source.column == null ? '' : `:${item.source.column}`}`
      : null
    const path = item.widgetPath.map((part) => escapeMarkdown(clean(part, 200))).filter(Boolean).join(' > ')
    const location = source ? `- File: ${escapeMarkdown(source)}\n` : ''
    const widgetPath = path ? `- Widget path: ${path}\n` : ''
    const comment = clean(item.comment, MAX_COMMENT_LENGTH)
    return `### ${index + 1}. ${name}\n\n- Intent: ${intentLabel(item.intent)}\n${location}${widgetPath}\n${bodyLabel(item.intent)}:\n${comment}`
  })
  return `## Flutter UI Feedback\n\n${sections.join('\n\n')}`.slice(0, MAX_MARKDOWN_LENGTH)
}
