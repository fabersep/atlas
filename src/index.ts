/** The library API: the same functions the `faber-atlas` command runs. */
export { scan, type ScanOptions, type ScanResult } from './scan/scan.js';
export { renderMap, isTestFile, type MapOptions, type ZoomLevel } from './queries/map.js';
export { flow, impact, renderFlow, UnknownSymbolError, type FlowEdgeKind, type FlowNode, type FlowOptions, type FlowResult } from './queries/flow.js';
export { diffImpact, renderDiffImpact, parseGitDiffLines, type DiffChangedSymbol, type DiffImpactResult, type ImpactConfidence } from './queries/diffImpact.js';
export { readTarget, renderReadTarget, type ReadTargetOptions, type ReadTargetResult } from './queries/read.js';
export { search, renderSearch, type SearchHit, type SearchOptions, type SearchResult } from './queries/search.js';
export { type SpecLine, type SpecLookup, type SpecMatch, type UnlinkedTest } from './queries/specs.js';
export { investigate, renderInvestigate, type InvestigateChain, type InvestigateExcerpt, type InvestigateOptions, type InvestigateResult } from './queries/investigate.js';
export { inferFileRoles, ROLE_TAGS } from './scan/roles.js';
export { neighborhood, UnknownFileError, type Neighborhood, type NeighborhoodEntry, type NeighborhoodOptions } from './queries/neighborhood.js';
export { rankHubs as hubs } from './graph/topology.js';
export { ensureFreshIndex, McpHandler, MCP_TOOLS, serveMcp, type McpServerOptions } from './mcp/server.js';
export { formatInitPlan, initReport } from './init/report.js';
export { planOrApplyInit, detectTargetEngines, type EngineName, type InitOptions, type InitResult } from './init/init.js';
export {
  readCurrentScoutConfigs,
  setScoutConfig,
  formatScoutStatus,
  discoverLiveAgyModels,
  CLAUDE_SCOUT_TIERS,
  ANTIGRAVITY_SCOUT_TIERS,
  type EffortLevel,
  type ScoutConfig,
  type ScoutEngine,
} from './init/scout.js';
export { computeStats, formatStats, formatShareCard, type AtlasStats } from './metrics/stats.js';
export { runDoctor, formatDoctor, type DoctorCheck, type DoctorReport } from './metrics/doctor.js';
export { readMetrics, type MetricEvent, type ScanMetricEvent, type McpCallMetricEvent } from './metrics/log.js';
export { readCodeMap, readTopology, OutputMissingError, OutputVersionError } from './outputs.js';
export { PACKS } from '../packs/index.js';
export { health, checkLimits } from './health/health.js';
export { compareHealth } from './health/compare.js';
export { HealthLimitsError } from './health/types.js';
export type * from './health/types.js';
export type { LanguagePack, ParsedFile, ParseInput, RawImport, ResolveInput, Resolution, ProjectView } from './packs/pack.js';
export { ParseError } from './packs/pack.js';
export { GENERATOR_VERSION, SCHEMA_VERSION, OUTPUT_FILES } from './version.js';
export type * from './model.js';
