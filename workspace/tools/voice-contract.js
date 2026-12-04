'use strict';
function isVoiceSurface(surface) {
  return surface === 'desktop-voice' || surface === 'assistant-voice';
}
function asksForProjects(message) {
  const text = String(message || '').trim();
  return text.length < 500 && /\bprojects\b/i.test(text) &&
    /\b(which|what|list|show|connected|registered)\b/i.test(text) &&
    !/\b(delete|remove|attach|switch|activate|create|rename)\b/i.test(text);
}
function briefReply(text, limit = 55) {
  const clean = String(text || '').replace(/```[\s\S]*?```/g, 'Code is available in the workspace.')
    .replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ');
  if (words.length <= limit) return clean;
  const prefix = words.slice(0, limit).join(' ');
  const lastSentence = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '));
  return lastSentence > prefix.length / 2 ? prefix.slice(0, lastSentence + 1) : prefix + '…';
}
module.exports = { isVoiceSurface, asksForProjects, briefReply };
