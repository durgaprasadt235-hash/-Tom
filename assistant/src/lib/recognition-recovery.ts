/** Bound service failures: an exposed browser API does not mean its speech service works. */
export function recognitionRecovery(error: string, failures: number) {
  if (error === 'not-allowed' || error === 'service-not-allowed') {
    return { stop: true, delay: 0, message: 'Microphone or speech-service access was refused. Allow microphone access in Chrome or Edge, or type your message below.' }
  }
  if (error === 'network' || error === 'audio-capture') {
    const stop = failures >= 3
    return {
      stop,
      delay: Math.min(failures * 1000, 5000),
      message: stop
        ? 'Voice recognition is unavailable in this browser or network. Your questions have not reached TOM. Open this URL in Chrome or Edge and initialise again, or type below.'
        : 'Voice recognition could not connect. Retrying; you can also type your question below.',
    }
  }
  return { stop: false, delay: 500, message: '' }
}
