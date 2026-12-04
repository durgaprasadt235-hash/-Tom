'use strict';

module.exports = async (_req, res) => {
  return res.status(404).json({ error: 'No paired local project' });
};
