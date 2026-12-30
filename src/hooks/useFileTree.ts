import { useState, useCallback, useEffect, useRef } from 'react'
import api, { type FileNode } from '../ipc-client'
export function useFileTree(projectPath: string, invalidate: (file: string) => void) {
  const [fileTree, setFileTree] = useState<FileNode[]>([])
  const currentRoot = useRef(projectPath)
  currentRoot.current = projectPath
  const onFileChanged = useRef(invalidate)
  onFileChanged.current = invalidate
  const refreshFileTree = useCallback(async () => {
    if (!projectPath) return
    try {
      const tree = await api.fs.listDir(projectPath)
      if (currentRoot.current === projectPath) setFileTree(tree)
    } catch (err) {
      console.error('Lỗi nạp cây thư mục:', err)
    }
  }, [projectPath])

  useEffect(() => {
    if (!projectPath) return
    const off = api.fs.onChanged(({ root, path, paths }) => {
      if (root === projectPath) {
        for (const changed of paths?.length ? paths : [path]) {
          onFileChanged.current(changed)
        }
        void refreshFileTree()
      }
    })
    void api.fs.watch(projectPath).catch(console.error)
    return () => {
      off()
      void api.fs.unwatch()
    }
  }, [projectPath, refreshFileTree])

  useEffect(() => {
    void refreshFileTree()
  }, [refreshFileTree])

  return { fileTree, refreshFileTree }
}
