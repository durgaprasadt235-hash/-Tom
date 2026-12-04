'use strict';

module.exports = async (_req, res) => {
  return res.status(200).json({
    reply: 'TOM Local Agent is not paired. Pair the local TOM runtime to run governed work.',
    task: { taskId: 'cloud-task', state: 'COMPLETED', label: 'TOM cloud task' },
    toolsUsed: []
  });
};
