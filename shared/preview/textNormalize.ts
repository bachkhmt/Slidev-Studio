export function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
export function countNonOverlapping(haystack: string, needle: string, stopBefore = Infinity): number {
  if (!needle) return 0
  let count = 0,
    cursor = 0
  while ((cursor = haystack.indexOf(needle, cursor)) !== -1 && cursor < stopBefore) {
    count++
    cursor += needle.length
  }
  return count
}
