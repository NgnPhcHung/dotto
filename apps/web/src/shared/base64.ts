// Chunks keep String.fromCharCode under the engine's argument limit.
const CHUNK = 0x8000

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK))
  }

  return btoa(binary)
}
