// iPadOS reports itself as a Mac with touch. A touch screen alone is not a mobile device.
export function isMobileDevice() {
  const ua = navigator.userAgent
  if ((navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile) return true
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true
  return false
}
