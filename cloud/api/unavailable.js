'use strict';

module.exports = async (_req, res) => {
  return res.status(503).json({ success: false, error: 'TOM Local Agent is not paired' });
};
