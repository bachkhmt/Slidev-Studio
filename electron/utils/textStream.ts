import { StringDecoder } from 'string_decoder'
import type { Readable } from 'stream'

export function onTextData(stream: Pick<Readable, 'on'> | null | undefined, handler: (text: string) => void): void {
  if (!stream) return
  const decoder = new StringDecoder('utf8')
  stream.on('data', (chunk: Buffer | string) => {
    const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
    if (text) handler(text)
  })
  stream.on('end', () => {
    const rest = decoder.end()
    if (rest) handler(rest)
  })
}
