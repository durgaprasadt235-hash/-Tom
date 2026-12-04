import { cpSync, existsSync, mkdirSync } from 'node:fs'
if (existsSync('node_modules/@mediapipe/tasks-vision/wasm')) {
  mkdirSync('public/mediapipe', { recursive: true })
  cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/mediapipe', { recursive: true })
}
