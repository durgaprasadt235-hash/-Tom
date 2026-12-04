// TOM built-in capability modules.
//
// Users describe project requirements. TOM designs the project-specific
// MCPs, tunnels, RAG, agents, and related capabilities from those
// requirements; users verify/test the design, then configure/connect it.
// Users do not build new MCP servers or new agents for each project.
// Capabilities stay non-executable until the corresponding TOM connector is
// configured and governed through the Action Gateway.
module.exports = [
  {
    id: 'tom-requirement-designer',
    name: 'TOM Requirement Designer',
    vendor: 'TOM',
    category: 'tom-builtins',
    description: 'TOM designs project-specific MCPs, tunnels, RAG, agents, and related capabilities from user requirements for verification, testing, configuration, and connection',
    icon: ' TOM',
    connectionType: 'built-in',
    availability: 'available',
    billingMode: 'included',
    builtIn: true,
    userBuildRequired: false,
    requirementDriven: true,
    capabilities: [
      { name: 'design.requirements.capture', description: 'Capture project requirements for TOM design', riskLevel: 'read', executable: false },
      { name: 'design.propose', description: 'Propose MCP, tunnel, RAG, and agent designs from project requirements', riskLevel: 'read', executable: false },
      { name: 'design.verify', description: 'Verify a proposed TOM design against project requirements', riskLevel: 'read', executable: false },
      { name: 'design.test', description: 'Test a proposed TOM design before configuration', riskLevel: 'execute', executable: false },
      { name: 'design.configure', description: 'Configure an approved TOM design for the project', riskLevel: 'execute', executable: false },
      { name: 'design.connect', description: 'Connect an approved and configured TOM design', riskLevel: 'execute', executable: false }
    ],
    riskLevels: ['read', 'execute'],
    supportedAuth: ['token'],
    installable: true,
    installed: false,
    enabled: false,
    status: 'configuration_required'
  },
  {
    id: 'tom-mcp-gateway',
    name: 'TOM MCP Gateway',
    vendor: 'TOM',
    category: 'tom-builtins',
    description: 'TOM designs project MCP access from requirements; users verify/test the design, then configure/connect MCP servers through TOM governance',
    icon: ' TOM',
    connectionType: 'built-in',
    availability: 'available',
    billingMode: 'included',
    builtIn: true,
    userBuildRequired: false,
    requirementDriven: true,
    capabilities: [
      { name: 'mcp.design.propose', description: 'Propose project MCP design from requirements', riskLevel: 'read', executable: false },
      { name: 'mcp.design.verify', description: 'Verify the proposed MCP design before connection', riskLevel: 'read', executable: false },
      { name: 'mcp.server.list', description: 'List MCP servers registered with TOM', riskLevel: 'read', executable: false },
      { name: 'mcp.tool.list', description: 'List governed MCP tools available to the project', riskLevel: 'read', executable: false },
      { name: 'mcp.configure', description: 'Configure an approved MCP design', riskLevel: 'execute', executable: false },
      { name: 'mcp.connect', description: 'Connect an approved MCP design', riskLevel: 'execute', executable: false },
      { name: 'mcp.tool.call', description: 'Call an approved MCP tool through TOM governance', riskLevel: 'execute', executable: false }
    ],
    riskLevels: ['read', 'execute'],
    supportedAuth: ['token', 'oauth'],
    installable: true,
    installed: false,
    enabled: false,
    status: 'configuration_required'
  },
  {
    id: 'tom-tunnel-manager',
    name: 'TOM Tunnel Manager',
    vendor: 'TOM',
    category: 'tom-builtins',
    description: 'TOM designs project tunnel access from requirements; users verify/test the design, then configure/connect tunnels through TOM governance',
    icon: ' TOM',
    connectionType: 'built-in',
    availability: 'available',
    billingMode: 'included',
    builtIn: true,
    userBuildRequired: false,
    requirementDriven: true,
    capabilities: [
      { name: 'tunnel.design.propose', description: 'Propose project tunnel design from requirements', riskLevel: 'read', executable: false },
      { name: 'tunnel.design.verify', description: 'Verify the proposed tunnel design before connection', riskLevel: 'read', executable: false },
      { name: 'tunnel.status', description: 'Read tunnel status and health', riskLevel: 'read', executable: false },
      { name: 'tunnel.configure', description: 'Configure an approved tunnel design', riskLevel: 'execute', executable: false },
      { name: 'tunnel.connect', description: 'Connect an approved tunnel design', riskLevel: 'execute', executable: false },
      { name: 'tunnel.start', description: 'Start an approved TOM-managed tunnel', riskLevel: 'execute', executable: false },
      { name: 'tunnel.stop', description: 'Stop a TOM-managed tunnel', riskLevel: 'execute', executable: false }
    ],
    riskLevels: ['read', 'execute'],
    supportedAuth: ['token'],
    installable: true,
    installed: false,
    enabled: false,
    status: 'configuration_required'
  },
  {
    id: 'tom-rag-knowledge',
    name: 'TOM RAG Knowledge',
    vendor: 'TOM',
    category: 'tom-builtins',
    description: 'TOM designs project RAG from requirements; users verify/test the design, then configure/connect knowledge retrieval through TOM governance',
    icon: ' TOM',
    connectionType: 'built-in',
    availability: 'available',
    billingMode: 'included',
    builtIn: true,
    userBuildRequired: false,
    requirementDriven: true,
    capabilities: [
      { name: 'rag.design.propose', description: 'Propose project RAG design from requirements', riskLevel: 'read', executable: false },
      { name: 'rag.design.verify', description: 'Verify the proposed RAG design before connection', riskLevel: 'read', executable: false },
      { name: 'rag.index.status', description: 'Read project knowledge index status', riskLevel: 'read', executable: false },
      { name: 'rag.search', description: 'Search registered project knowledge with citations', riskLevel: 'read', executable: false },
      { name: 'rag.configure', description: 'Configure an approved RAG design', riskLevel: 'execute', executable: false },
      { name: 'rag.connect', description: 'Connect an approved RAG design', riskLevel: 'execute', executable: false },
      { name: 'rag.index.refresh', description: 'Refresh the project knowledge index through TOM governance', riskLevel: 'execute', executable: false }
    ],
    riskLevels: ['read', 'execute'],
    supportedAuth: ['token'],
    installable: true,
    installed: false,
    enabled: false,
    status: 'configuration_required'
  },
  {
    id: 'tom-agent-runtime',
    name: 'TOM Agent Runtime',
    vendor: 'TOM',
    category: 'tom-builtins',
    description: 'TOM designs project agents from requirements; users verify/test the design, then configure/connect governed agents through TOM approvals, evidence, and audit',
    icon: ' TOM',
    connectionType: 'built-in',
    availability: 'available',
    billingMode: 'included',
    builtIn: true,
    userBuildRequired: false,
    requirementDriven: true,
    capabilities: [
      { name: 'agent.design.propose', description: 'Propose project agent design from requirements', riskLevel: 'read', executable: false },
      { name: 'agent.design.verify', description: 'Verify the proposed agent design before connection', riskLevel: 'read', executable: false },
      { name: 'agent.configure', description: 'Configure an approved agent design', riskLevel: 'execute', executable: false },
      { name: 'agent.connect', description: 'Connect an approved agent design', riskLevel: 'execute', executable: false },
      { name: 'agent.run.propose', description: 'Propose a governed agent run for approval', riskLevel: 'execute', executable: false },
      { name: 'agent.run.status', description: 'Read governed agent run status', riskLevel: 'read', executable: false },
      { name: 'agent.run.evidence', description: 'Read evidence recorded for a governed agent run', riskLevel: 'read', executable: false }
    ],
    riskLevels: ['read', 'execute'],
    supportedAuth: ['token'],
    installable: true,
    installed: false,
    enabled: false,
    status: 'configuration_required'
  }
];
