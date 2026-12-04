'use strict';

// GET /api/app — TOM live application module registry.
// Cloud-safe metadata only: no local execution, no credentials, no host data.

module.exports = async (_req, res) => {
  res.status(200).json({
    service: 'tom',
    version: '0.1.0',
    application: 'TOM',
    assistant: {
      name: 'TOM Assistant',
      mode: 'gateway',
      status: 'available'
    },
    modules: [
      { id: 'home', label: 'Home', status: 'available' },
      { id: 'command', label: 'Command', status: 'available' },
      { id: 'projects', label: 'Projects', status: 'available' },
      { id: 'assistant', label: 'Assistant', status: 'available' },
      { id: 'approvals', label: 'Approvals', status: 'available' },
      { id: 'activity', label: 'Activity', status: 'available' },
      { id: 'connections', label: 'Connections', status: 'configuration_required' },
      { id: 'settings', label: 'Settings', status: 'available' }
    ],
    builtIns: [
      { id: 'requirement-designer', label: 'Requirement Designer', status: 'configuration_required' },
      { id: 'mcp-gateway', label: 'MCP Gateway', status: 'configuration_required' },
      { id: 'tunnel-manager', label: 'Tunnel Manager', status: 'configuration_required' },
      { id: 'rag-knowledge', label: 'RAG Knowledge', status: 'configuration_required' },
      { id: 'agents', label: 'Agents', status: 'configuration_required' }
    ]
  });
};
