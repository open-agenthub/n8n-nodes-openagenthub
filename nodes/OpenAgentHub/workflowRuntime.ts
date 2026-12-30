// A community package can retain a private n8n-workflow peer after an update.
// Its classes and Zod dependency may differ from the host. Resolve runtime values
// from n8n's entry module, just as the host does; type-only imports remain local.
const hostModule = require.main ?? module;
const workflow: typeof import("n8n-workflow") =
  hostModule.require("n8n-workflow");
export const {
  VersionedNodeType,
  NodeOperationError,
  NodeConnectionTypes,
  OperationalError,
} = workflow;
