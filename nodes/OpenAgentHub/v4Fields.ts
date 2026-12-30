import type { INodeProperties } from "n8n-workflow";

const create = { show: { operation: ["create"] } };
export const v4Fields: INodeProperties[] = [
  {
    displayName: "Auto Approve",
    name: "autoApprove",
    type: "boolean",
    default: false,
    displayOptions: create,
    description:
      "Whether to automatically approve tool requests. Enable only for sessions that should run without manual tool approval.",
  },
  {
    displayName: "Repository Source",
    name: "repositorySource",
    type: "options",
    default: "manual",
    displayOptions: create,
    options: [
      { name: "Manual Clone URLs", value: "manual" },
      { name: "Browse Connected Git Accounts", value: "connected" },
    ],
    description:
      "Stored Git PATs authenticate manual clones. Browsing connected GitHub/GitLab OAuth accounts requires an unrestricted AgentHub API token.",
  },
  {
    displayName:
      "If Git options cannot load, run the Check Git Access operation to see a safe connection/permission diagnosis. You can also use Manual Clone URLs with stored Git credentials.",
    name: "gitAccessNotice",
    type: "notice",
    default: "",
    displayOptions: {
      show: { operation: ["create"], repositorySource: ["connected"] },
    },
  },
  {
    displayName: "Project Name or ID",
    name: "projectId",
    type: "options",
    default: "",
    typeOptions: { loadOptionsMethod: "getProjects" },
    displayOptions: create,
    description:
      'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
  },
  {
    displayName: "MCP Configuration Source",
    name: "mcpSource",
    type: "options",
    default: "inline",
    displayOptions: create,
    options: [
      { name: "Paste JSON", value: "inline" },
      { name: "Saved AgentHub Servers", value: "library" },
      { name: "JSON and Saved Servers", value: "both" },
      { name: "None", value: "none" },
    ],
  },
  {
    displayName: "MCP Configuration (JSON)",
    name: "mcpConfigJson",
    type: "json",
    default: "",
    placeholder:
      '{"mcpServers":{"docs":{"type":"http","url":"https://mcp.example.com/mcp"}}}',
    displayOptions: {
      show: { operation: ["create"], mcpSource: ["inline", "both"] },
    },
    description:
      "Paste an mcpServers configuration or a server-name map. Leave empty for no inline servers. Use expressions for secrets; this field is saved in the workflow.",
  },
  {
    displayName: "MCP Server Names or IDs",
    name: "mcpServerIds",
    type: "multiOptions",
    default: [],
    typeOptions: { loadOptionsMethod: "getMcpServers" },
    displayOptions: {
      show: { operation: ["create"], mcpSource: ["library", "both"] },
    },
    description:
      'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
  },
  {
    displayName: "Delivery",
    name: "deliveryMode",
    type: "options",
    default: "queued",
    displayOptions: { show: { operation: ["sendMessage"] } },
    options: [
      { name: "Queue for Next Turn", value: "queued" },
      { name: "Send Immediately", value: "immediate" },
      { name: "Interrupt and Send Immediately", value: "interrupt" },
    ],
    description:
      "Immediate delivery pushes to an available running agent; the backend may fall back to its inbox. Interrupt explicitly stops the current turn.",
  },
  {
    displayName: "Message Limit",
    name: "messageLimit",
    type: "number",
    default: 20,
    typeOptions: { minValue: 1, maxValue: 100 },
    displayOptions: { show: { operation: ["messages"] } },
    description: "Number of most recent messages to return (newest first)",
  },
  {
    displayName: "Before Cursor",
    name: "messageCursor",
    type: "string",
    default: "",
    displayOptions: { show: { operation: ["messages"] } },
    description:
      "Leave empty for the latest messages. Pass nextCursor from a previous page to fetch older messages.",
  },
];

export function version4Properties(
  properties: INodeProperties[],
): INodeProperties[] {
  const removed = [
    "manualMcpServers",
    "mcpServerIds",
    "customMcpEnabled",
    "mcpConfigJson",
    "projectId",
  ];
  const result: INodeProperties[] = [];
  const inserted = new Set<string>();
  const insert = (...names: string[]) => {
    for (const name of names) {
      if (!inserted.has(name)) {
        result.push(structuredClone(v4Fields.find((p) => p.name === name)!));
        inserted.add(name);
      }
    }
  };
  for (const property of properties) {
    if (property.name === "repositoryProviders")
      insert("repositorySource", "gitAccessNotice");
    if (property.name === "projectId") insert("projectId");
    if (property.name === "manualMcpServers")
      insert("mcpSource", "mcpConfigJson", "mcpServerIds");
    if (property.name === "policyMode") insert("autoApprove");
    if (removed.includes(property.name)) continue;
    const copy = structuredClone(property);
    if (copy.displayOptions?.show?.["@version"]?.includes(3))
      copy.displayOptions.show["@version"] = [
        ...copy.displayOptions.show["@version"],
        4,
      ];
    if (
      ["repositoryProviders", "repositorySearch", "connectedRepos"].includes(
        copy.name,
      )
    )
      copy.displayOptions = {
        show: { ...copy.displayOptions?.show, repositorySource: ["connected"] },
      };
    if (copy.name === "container")
      copy.options = copy.options?.filter((o) => o.name !== "autoApprove");
    if (copy.name === "sessionId")
      copy.displayOptions = {
        hide: { operation: ["create", "list", "gitAccess"] },
      };
    if (copy.typeOptions?.loadOptionsDependsOn)
      copy.typeOptions.loadOptionsDependsOn =
        copy.typeOptions.loadOptionsDependsOn.filter(
          (p) => p !== "creationAuthentication",
        );
    result.push(copy);
    if (copy.name === "message") insert("deliveryMode");
  }
  insert(...v4Fields.map((p) => p.name));
  return result;
}
