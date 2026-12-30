import {
  NodeOperationError,
  NodeConnectionTypes,
  VersionedNodeType,
} from "./workflowRuntime";
import type {
  IDataObject,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from "n8n-workflow";
import {
  messageBody,
  objectJson,
  request,
  segment,
  testApiCredential,
} from "./transport";

import { sessionFields } from "./sessionFields";
import { buildSessionPayload } from "./sessionPayload";
import { loadOptions, checkGitAccess } from "./discovery";
import { version4Properties } from "./v4Fields";

const remoteOperations = [
  "create",
  "get",
  "list",
  "stop",
  "resume",
  "delete",
  "sendMessage",
  "transcript",
];
const tokenOperations = [
  ...remoteOperations,
  "update",
  "switchCredential",
  "shares",
  "shareUser",
  "shareLink",
  "revokeUser",
  "revokeLink",
];
class OpenAgentHubVersion implements INodeType {
  constructor(version: 1 | 2 | 3 | 4) {
    this.description = {
      ...this.description,
      version,
      credentials:
        version === 1
          ? [
              {
                name: "openAgentHubApi",
                required: true,
                testedBy: "testApiCredential",
                displayOptions: { show: { operation: remoteOperations } },
              },
              {
                name: "openAgentHubEeApi",
                required: true,
                testedBy: "testApiCredential",
                displayOptions: { hide: { operation: remoteOperations } },
              },
            ]
          : this.description.credentials,
    };
    if (version >= 3) {
      this.description.credentials = [
        {
          name: "openAgentHubApi",
          required: true,
          testedBy: "testApiCredential",
        },
      ];
      this.description.properties = this.description.properties.filter(
        (property) =>
          !["creationAuthentication", "creationCredentialsNotice"].includes(
            property.name,
          ),
      );
      this.description.properties = this.description.properties
        .filter(
          (property) =>
            !property.displayOptions?.show?.creationAuthentication?.includes(
              "user",
            ),
        )
        .map((property) => {
          const copy = structuredClone(property);
          if (copy.displayOptions?.show?.creationAuthentication)
            delete copy.displayOptions.show.creationAuthentication;
          return copy;
        });
      const operation = this.description.properties.find(
        (property) => property.name === "operation",
      )!;
      operation.options = operation.options?.filter(
        (option) =>
          "value" in option &&
          [
            ...tokenOperations,
            ...(version >= 4 ? ["messages", "gitAccess"] : []),
          ].includes(String(option.value)),
      );
    }
    if (version === 4) {
      this.description.properties = version4Properties(
        this.description.properties,
      );
      const op = this.description.properties.find(
        (p) => p.name === "operation",
      )!;
      op.options = [
        ...(op.options ?? []),
        {
          name: "Check Git Access",
          value: "gitAccess",
          action: "Check git access",
        },
      ];
      const messages = op.options.find(
        (o) => "value" in o && o.value === "messages",
      );
      if (messages && "value" in messages) {
        messages.name = "Get Last Messages";
        messages.action = "Get last messages";
      }
    }
  }
  methods = { credentialTest: { testApiCredential }, loadOptions };
  description: INodeTypeDescription = {
    usableAsTool: true,
    icon: { light: "file:openagenthub.png", dark: "file:openagenthub.png" },
    subtitle: "OpenAgentHub sessions and messages",
    displayName: "OpenAgentHub",
    name: "openAgentHub",
    group: ["transform"],
    version: 2,
    defaultVersion: 4,
    description: "Manage agent sessions, messages and Enterprise sharing",
    defaults: { name: "OpenAgentHub" },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [
      {
        name: "openAgentHubApi",
        required: false,
        testedBy: "testApiCredential",
        displayOptions: { show: { operation: remoteOperations } },
      },
      {
        name: "openAgentHubEeApi",
        required: false,
        testedBy: "testApiCredential",
        displayOptions: {
          show: {
            operation: [
              "create",
              "conversation",
              "messages",
              "update",
              "switchCredential",
              "shares",
              "shareUser",
              "shareLink",
              "revokeUser",
              "revokeLink",
            ],
          },
        },
      },
    ],
    properties: [
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        default: "create",
        options: [
          {
            name: "Create Session",
            value: "create",
            action: "Create a session",
          },
          {
            name: "Create Share Link (Enterprise)",
            value: "shareLink",
            action: "Create a session share link",
          },
          {
            name: "Delete Session",
            value: "delete",
            action: "Delete a session permanently",
          },
          {
            name: "Get Conversation (Integration)",
            value: "conversation",
            action: "Read structured conversation data",
          },
          {
            name: "Get Recent Messages",
            value: "messages",
            action: "Get the latest twenty agent messages",
          },
          { name: "Get Session", value: "get", action: "Get a session" },
          {
            name: "Get Transcript",
            value: "transcript",
            action: "Read a transcript page",
          },
          { name: "List Sessions", value: "list", action: "List sessions" },
          {
            name: "List Shares (Enterprise)",
            value: "shares",
            action: "List session shares",
          },
          {
            name: "Resume Session",
            value: "resume",
            action: "Resume a session",
          },
          {
            name: "Revoke Share Link (Enterprise)",
            value: "revokeLink",
            action: "Revoke a share link",
          },
          {
            name: "Revoke User Share (Enterprise)",
            value: "revokeUser",
            action: "Revoke a user share",
          },
          {
            name: "Send Message",
            value: "sendMessage",
            action: "Send a message to a session",
          },
          {
            name: "Share With User (Enterprise)",
            value: "shareUser",
            action: "Share a session with a user",
          },
          {
            name: "Stop (Pause) Session",
            value: "stop",
            action: "Pause a session and preserve state",
          },
          {
            name: "Switch Credential (Integration)",
            value: "switchCredential",
            action: "Switch the live provider credential",
          },
          {
            name: "Update Session",
            value: "update",
            action: "Update session settings",
          },
        ],
      },
      {
        displayName: "AgentHub Authentication",
        name: "creationAuthentication",
        type: "options",
        noDataExpression: true,
        default: "personal",
        options: [
          {
            name: "Personal API Token",
            value: "personal",
            description:
              "Saved login and Git-token selection; enter repositories and catalog IDs manually",
          },
          {
            name: "User Access Token",
            value: "user",
            description:
              "Browse connected Git accounts, repositories, projects and MCP servers like the AgentHub UI",
          },
        ],
        displayOptions: { show: { operation: ["create"], "@version": [2, 3] } },
      },
      {
        displayName:
          "For creation, configure only the credential selected by AgentHub Authentication. Other operations use the credential for their API. A missing selected credential is reported when the node runs.",
        name: "creationCredentialsNotice",
        type: "notice",
        default: "",
        displayOptions: { show: { operation: ["create"], "@version": [2, 3] } },
      },
      ...sessionFields,
      {
        displayName: "System Prompt",
        name: "systemPrompt",
        type: "string",
        typeOptions: { rows: 4 },
        default: "",
        description:
          "Standing instructions appended to the agent system prompt",
        displayOptions: { show: { operation: ["create"], "@version": [2, 3] } },
      },
      {
        displayName: "Container and Resources",
        name: "container",
        type: "collection",
        default: {},
        placeholder: "Add Option",
        options: [
          {
            displayName: "Auto Approve",
            name: "autoApprove",
            type: "boolean",
            default: false,
            description: "Whether to approve tool requests automatically",
          },
          {
            displayName: "Container Image",
            name: "image",
            type: "string",
            default: "",
            description: "Leave empty to use the default image for the harness",
          },
          {
            displayName: "CPU",
            name: "cpu",
            type: "string",
            default: "500m",
            description:
              "Kubernetes CPU quantity: 500m is half a CPU core, 1 is one core",
          },
          {
            displayName: "Memory",
            name: "memory",
            type: "string",
            default: "1Gi",
            description: "Kubernetes memory quantity, for example 512Mi or 2Gi",
          },
          {
            displayName: "Parent Session ID",
            name: "parentSessionId",
            type: "string",
            default: "",
            description:
              "Optional existing parent session; leave empty for an independent session",
          },
          {
            displayName: "Run as Root",
            name: "runAsRoot",
            type: "boolean",
            default: false,
            description: "Whether to run as root inside the session container",
          },
        ],
        displayOptions: { show: { operation: ["create"], "@version": [2, 3] } },
      },
      {
        displayName: "Session ID",
        name: "sessionId",
        type: "string",
        default: "",
        required: true,
        displayOptions: { hide: { operation: ["create", "list"] } },
      },
      {
        displayName: "Session Settings (JSON)",
        name: "settings",
        type: "json",
        default: "{}",
        description:
          "Create/update request. Supports systemPrompt, credentialId (integration), repos, policy, MCP sources, projectId and parentSessionId. Use credential IDs instead of secrets.",
        displayOptions: { show: { operation: ["update"] } },
      },
      {
        displayName: "Session Settings (JSON)",
        name: "settings",
        type: "json",
        default: "{}",
        displayOptions: { show: { operation: ["create"], "@version": [1] } },
      },
      {
        displayName: "Message",
        name: "message",
        type: "string",
        typeOptions: { rows: 4 },
        default: "",
        required: true,
        displayOptions: { show: { operation: ["sendMessage"] } },
      },
      {
        displayName: "Offset",
        name: "offset",
        type: "number",
        typeOptions: { minValue: 0 },
        default: 0,
        displayOptions: { show: { operation: ["transcript", "conversation"] } },
      },
      {
        displayName: "Page Size",
        name: "pageSize",
        type: "number",
        typeOptions: { minValue: 1, maxValue: 1000000 },
        default: 1000,
        description:
          "Transcript characters, or conversation entries (maximum 5000)",
        displayOptions: { show: { operation: ["transcript", "conversation"] } },
      },
      {
        displayName: "Credential ID",
        name: "credentialId",
        type: "string",
        default: "",
        required: true,
        displayOptions: { show: { operation: ["switchCredential"] } },
      },
      {
        displayName: "Recipient",
        name: "recipient",
        type: "string",
        default: "",
        required: true,
        displayOptions: { show: { operation: ["shareUser", "revokeUser"] } },
      },
      {
        displayName: "Role",
        name: "role",
        type: "options",
        default: "viewer",
        options: [
          { name: "Viewer", value: "viewer" },
          { name: "Collaborator", value: "collaborator" },
        ],
        displayOptions: { show: { operation: ["shareUser", "shareLink"] } },
      },
      {
        displayName: "Expires At",
        name: "expiresAt",
        type: "string",
        default: "",
        placeholder: "2026-12-31T23:59:59Z",
        description:
          "Optional ISO 8601 expiry. Empty creates a link without an expiry.",
        displayOptions: { show: { operation: ["shareLink"] } },
      },
      {
        displayName: "Link ID",
        name: "linkId",
        type: "string",
        default: "",
        required: true,
        displayOptions: { show: { operation: ["revokeLink"] } },
      },
      {
        displayName: "Confirm Deletion",
        name: "confirmDelete",
        type: "boolean",
        default: false,
        description:
          "Whether to permanently delete this session and its associated resources",
        displayOptions: { show: { operation: ["delete"] } },
      },
    ],
  };
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const output: INodeExecutionData[] = [];
    for (let i = 0; i < this.getInputData().length; i++) {
      try {
        const op = this.getNodeParameter("operation", i) as string;
        const modern = this.getNode().typeVersion >= 4;
        if (op === "gitAccess" && modern) {
          output.push({
            json: await checkGitAccess(this),
            pairedItem: { item: i },
          });
          continue;
        }
        const nativeCreate = op === "create" && this.getNode().typeVersion >= 2;
        const tokenOnly = this.getNode().typeVersion >= 3;
        const authentication =
          nativeCreate && !tokenOnly
            ? this.getNodeParameter("creationAuthentication", i, "personal")
            : "personal";
        if (authentication !== "personal" && authentication !== "user")
          throw new NodeOperationError(
            this.getNode(),
            "Choose a supported AgentHub authentication method",
          );
        const credential = tokenOnly
          ? "openAgentHubApi"
          : nativeCreate && authentication === "user"
            ? "openAgentHubEeApi"
            : remoteOperations.includes(op)
              ? "openAgentHubApi"
              : "openAgentHubEeApi";
        if (
          tokenOnly &&
          ![...tokenOperations, ...(modern ? ["messages"] : [])].includes(op)
        )
          throw new NodeOperationError(
            this.getNode(),
            "This operation requires a personal-token backend endpoint that is not available yet.",
          );
        const prefix =
          credential === "openAgentHubApi"
            ? "/api/remote/sessions"
            : "/api/sessions";
        const id = ["create", "list"].includes(op)
          ? ""
          : segment(this.getNodeParameter("sessionId", i));
        let method: "GET" | "POST" | "PATCH" | "DELETE" = "GET";
        let path = prefix + (id ? `/${id}` : "");
        let body: IDataObject | undefined;
        let qs: IDataObject | undefined;
        switch (op) {
          case "create":
          case "update":
            method = op === "create" ? "POST" : "PATCH";
            body = nativeCreate
              ? buildSessionPayload(this, i)
              : objectJson(this.getNodeParameter("settings", i));
            if (op === "create")
              body = { autoApprove: false, runAsRoot: false, ...body };
            break;
          case "stop":
          case "resume":
            method = "POST";
            path += op === "stop" ? "/pause" : "/resume";
            break;
          case "delete":
            if (this.getNodeParameter("confirmDelete", i) !== true)
              throw new NodeOperationError(
                this.getNode(),
                "Enable Confirm Deletion to delete a session",
              );
            method = "DELETE";
            break;
          case "sendMessage":
            method = "POST";
            path += "/messages";
            body = { body: messageBody(this.getNodeParameter("message", i)) };
            if (modern) {
              const delivery = this.getNodeParameter(
                "deliveryMode",
                i,
                "queued",
              );
              if (
                !["queued", "immediate", "interrupt"].includes(String(delivery))
              )
                throw new NodeOperationError(
                  this.getNode(),
                  "Choose a supported message delivery mode",
                );
              body.priority = delivery !== "queued";
              body.interrupt = delivery === "interrupt";
            }
            break;
          case "transcript":
          case "conversation": {
            path += `/${op}`;
            const offset = Number(this.getNodeParameter("offset", i));
            const size = Number(this.getNodeParameter("pageSize", i));
            if (
              !Number.isSafeInteger(offset) ||
              offset < 0 ||
              offset > 2147483647 ||
              !Number.isSafeInteger(size) ||
              size < 1 ||
              size > (op === "conversation" ? 5000 : 1000000)
            )
              throw new NodeOperationError(
                this.getNode(),
                "Invalid pagination bounds",
              );
            qs = { offset, [op === "conversation" ? "max" : "maxChars"]: size };
            break;
          }
          case "messages":
            path += "/messages";
            if (modern) {
              const limit = Number(
                this.getNodeParameter("messageLimit", i, 20),
              );
              const cursor = this.getNodeParameter("messageCursor", i, "");
              if (
                !Number.isSafeInteger(limit) ||
                limit < 1 ||
                limit > 100 ||
                typeof cursor !== "string"
              )
                throw new NodeOperationError(
                  this.getNode(),
                  "Use a message limit between 1 and 100 and a string cursor",
                );
              qs = { limit, ...(cursor ? { cursor } : {}) };
            }
            break;
          case "switchCredential":
            method = "PATCH";
            path += "/credential";
            body = {
              credentialId: this.getNodeParameter("credentialId", i) as string,
            };
            break;
          case "shares":
          case "shareUser":
          case "shareLink":
          case "revokeUser":
          case "revokeLink":
            path = tokenOnly
              ? `/api/remote/sessions/${id}/shares`
              : `/api/ee/sessions/${id}/shares`;
            if (op === "shareUser") {
              method = "POST";
              path += "/users";
              body = {
                recipient: this.getNodeParameter("recipient", i) as string,
                role: this.getNodeParameter("role", i) as string,
              };
            }
            if (op === "shareLink") {
              method = "POST";
              path += "/links";
              const expiry = this.getNodeParameter("expiresAt", i) as string;
              if (
                expiry &&
                (!/^\d{4}-\d\d-\d\dT/.test(expiry) ||
                  !Number.isFinite(Date.parse(expiry)))
              )
                throw new NodeOperationError(
                  this.getNode(),
                  "Expiry must be an ISO 8601 date",
                );
              body = {
                role: this.getNodeParameter("role", i) as string,
                expiresAt: expiry || null,
              };
            }
            if (op === "revokeUser") {
              method = "DELETE";
              path +=
                "/users/" + segment(this.getNodeParameter("recipient", i));
            }
            if (op === "revokeLink") {
              method = "DELETE";
              path += "/links/" + segment(this.getNodeParameter("linkId", i));
            }
            break;
          case "get":
          case "list":
            break;
          default:
            throw new NodeOperationError(
              this.getNode(),
              "Unsupported operation",
            );
        }
        const result = await request(this, credential, method, path, body, qs);
        if (
          modern &&
          op === "messages" &&
          (!result ||
            typeof result !== "object" ||
            !Array.isArray((result as IDataObject).messages) ||
            !(
              (result as IDataObject).nextCursor === null ||
              typeof (result as IDataObject).nextCursor === "string"
            ))
        )
          throw new NodeOperationError(
            this.getNode(),
            "Invalid message page response; update AgentHub to a version providing the remote messages endpoint",
          );
        const rows = Array.isArray(result)
          ? result
          : [
              result === undefined || result === null || result === ""
                ? { success: true }
                : result,
            ];
        if (
          rows.some(
            (row) => !row || typeof row !== "object" || Array.isArray(row),
          )
        )
          throw new NodeOperationError(this.getNode(), "Invalid API response");
        for (const row of rows)
          output.push({ json: row as IDataObject, pairedItem: { item: i } });
      } catch (error) {
        const safeError = new NodeOperationError(
          this.getNode(),
          error as Error,
          { itemIndex: i },
        );
        if (!this.continueOnFail()) throw safeError;
        output.push({
          json: { error: (error as Error).message },
          pairedItem: { item: i },
        });
      }
    }
    return [output];
  }
}

export class OpenAgentHub extends VersionedNodeType {
  methods = { credentialTest: { testApiCredential } };
  constructor() {
    const versions = {
      1: new OpenAgentHubVersion(1),
      2: new OpenAgentHubVersion(2),
      3: new OpenAgentHubVersion(3),
      4: new OpenAgentHubVersion(4),
    };
    const description = versions[4].description;
    super(versions, {
      displayName: description.displayName,
      name: description.name,
      group: description.group,
      description: description.description,
      icon: description.icon,
      defaultVersion: 4,
    });
    // Older installations can retain a separate n8n-workflow peer copy.
    // Keep credential tests discoverable even when the host instanceof check differs.
    Object.assign(this.description, {
      credentials: [
        { name: "openAgentHubApi", testedBy: "testApiCredential" },
        { name: "openAgentHubEeApi", testedBy: "testApiCredential" },
      ],
    });
  }
}
