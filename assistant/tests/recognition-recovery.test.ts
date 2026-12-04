import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recognitionRecovery } from '../src/lib/recognition-recovery'
test('network failures back off and stop instead of endlessly restarting', () => {
  assert.equal(recognitionRecovery('network', 1).stop, false)
  assert.ok(recognitionRecovery('network', 2).delay > recognitionRecovery('network', 1).delay)
  const failed = recognitionRecovery('network', 3)
  assert.equal(failed.stop, true)
  assert.match(failed.message, /questions have not reached TOM/)
})
test('permission denial stops immediately while ordinary no-speech can recover', () => {
  assert.equal(recognitionRecovery('not-allowed', 1).stop, true)
  assert.equal(recognitionRecovery('no-speech', 10).stop, false)
})
