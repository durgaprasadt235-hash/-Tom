'use strict';

module.exports = async (req, res) => {
  if (req.method === 'POST') {
    return res.status(200).json({ partial: true, error: 'TOM Local Agent is not paired' });
  }
  return res.status(200).json({ projects: [], activeId: '' });
};
