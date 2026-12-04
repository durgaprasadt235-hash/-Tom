'use strict';

const task = { taskId: 'cloud-task', state: 'IDLE', label: 'TOM cloud task' };

module.exports = async (_req, res) => {
  return res.status(200).json({ task });
};
