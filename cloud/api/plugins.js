'use strict';

module.exports = async (req, res) => {
  if (req.method === 'POST') {
    return res.status(200).json({ ok: true, status: 'configuration_required' });
  }
  return res.status(200).json([]);
};
