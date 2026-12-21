export type EditorService = {
  register: () => Promise<void>
}

export const createEditorService = (register: () => Promise<void>): EditorService => ({ register })
