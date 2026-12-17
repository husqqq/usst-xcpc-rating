export function safeHttpUrl(url?: string | null): string | null {
  if (!url || !/^https?:\/\/[^/\\?#\s]/i.test(url.trim())) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}
