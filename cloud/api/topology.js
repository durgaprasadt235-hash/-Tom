'use strict';

module.exports = async (req, res) => {
  const projectId = (req.query && req.query.projectId) || 'tom';
  return res.status(200).json({
    project: { id: projectId, name: 'Tom Workspace' },
    nodes: [{ id: 'project:tom', type: 'project', label: 'Tom Workspace' }],
    edges: [],
    activity: [],
    observedAt: new Date().toISOString()
  });
};
