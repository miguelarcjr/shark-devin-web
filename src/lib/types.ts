export type RepoLanguage = 'typescript' | 'java' | 'go' | 'python' | 'generic';

export interface RepoItem {
  id: string;
  name: string;
  slug: string;
  source_type: 'local' | 'clone';
  local_path: string;
  git_url: string | null;
  default_branch: string;
  language: RepoLanguage;
  included_in_env: number;
  sort_order: number;
  blueprint_yaml: string;
  browser_check_enabled: number;
  browser_check_url: string | null;
  browser_start_cmd: string | null;
  wiki_synced_sha: string | null;
  wiki_synced_at: string | null;
  created_at: string;
  isGit?: boolean;
  commitsBehindWiki?: number;
  pagesCount?: number;
}

export interface SessionItem {
  id: string;
  title: string;
  mode: 'agent' | 'ask';
  ask_sub_mode: 'auto' | 'qa' | 'plan' | null;
  deep_mode: number;
  status: string;
  parent_session_id: string | null;
  selected_repos_json: string;
  branch_name: string | null;
  plan_json: string | null;
  user_clarifications: string | null;
  frozen_contracts_json: string;
  lsp_engines_json: string;
  total_tokens: number;
  created_at: string;
  updated_at: string;
}

export interface SessionEventItem {
  id: number;
  session_id: string;
  seq: number;
  event_type: string;
  payload_json: string;
  created_at: string;
}

export interface SessionMessageItem {
  id: number;
  session_id: string;
  turn_index: number;
  role: 'user' | 'assistant' | 'system';
  content_md: string;
  meta_json: string;
  created_at: string;
}

export interface WavePlanItem {
  waveIndex: number;
  repo: string;
  objective: string;
  targetFiles: string[];
  requiredExports?: string[];
  crossRepoSymbolsNeeded?: string[];
}

export interface WavePlanData {
  modeAction: 'chat' | 'plan' | 'build';
  selectedRepos: string[];
  ignoredRepos: string[];
  rationale: string;
  waves: WavePlanItem[];
}

export interface AskResultData {
  resolvedIntent: 'qa' | 'plan';
  selectedRepos: string[];
  ignoredRepos: string[];
  answerMarkdown: string;
  confidence: {
    level: 'High' | 'Medium' | 'Low';
    completenessPercent: number;
    assumptions: string[];
  };
  openQuestions: string[];
  plan?: WavePlanData;
}

export interface WikiPageItem {
  id: string;
  repo_id: string;
  branch: string;
  slug: string;
  title: string;
  parent_slug: string | null;
  order_index: number;
  scope_files_json: string;
  covered_symbols_json: string;
  relevant_files_json: string;
  content_md: string;
  grounding_json: string;
  last_synced_sha: string;
  updated_at: string;
}

export interface WikiSymbolItem {
  id: string;
  repo_id: string;
  path: string;
  name: string;
  kind: string;
  signature: string;
  line: number;
  wiki_pages_json: string;
}

export interface CustomizationItem {
  id: string;
  kind: 'skill' | 'mcp' | 'hook' | 'rule';
  scope: 'global' | 'repo';
  repoId: string | null;
  name: string;
  description: string;
  triggerType: 'always' | 'glob' | 'auto' | 'manual';
  globPattern: string | null;
  payload: Record<string, any>;
  enabled: boolean;
  source: 'platform_db' | 'repository';
  sourcePath?: string;
  readOnly: boolean;
}

export interface CustomizationVersion {
  id: number;
  version: number;
  payload_json: string;
  created_at: string;
}

export interface MemoryFileItem {
  id: string;
  path: string;
  repo_id: string | null;
  content_md: string;
  updated_at: string;
}

export interface SecretMetaItem {
  id: string;
  scope: 'global' | 'repo';
  repo_id: string | null;
  key: string;
  note: string;
  updated_at: string;
  maskedValue: string;
}

export interface AuditProposalItem {
  id: string;
  session_id: string;
  summary: string;
  findings_json: string;
  proposed_changes_json: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface StackSpotAgentTemplateItem {
  id: 'agent' | 'worker';
  name: string;
  roleLabel: string;
  description: string;
  usedIn: string[];
  schemaJson: string;
  schemaMinifiedJson: string;
  schemaCharCount?: number;
  schemaPrettyCharCount?: number;
  systemPrompt: string;
}

export interface StackSpotAuthStatusItem {
  configured: boolean;
  hasEnvToken: boolean;
  hasStoredToken: boolean;
  hasClientCredentials: boolean;
  hasSavedCredentials?: boolean;
  maskedClientId?: string;
  hasSavedClientId?: boolean;
  hasSavedClientKey?: boolean;
  expiresAt?: number;
  realm?: string;
}

export interface AiProviderConfigPayload {
  provider: 'openai-compatible' | 'stackspot';
  openaiConfigured: boolean;
  openaiCompatible?: {
    baseURL: string;
    model: string;
    hasSavedApiKey: boolean;
    hasSharkRcFallback: boolean;
  };
  stackspot: {
    realm: string;
    agentId: string;
    workerAgentId: string;
    agentVersion: string;
    workerAgentVersion: string;
    useServerConversation: boolean;
    maxConcurrency: number;
    authStatus: StackSpotAuthStatusItem;
  };
}

export interface SettingsPayload {
  deepwiki: {
    effort: 'low' | 'medium' | 'high';
    autoUpdate: 'manual' | 'on_use' | 'weekly';
    language: string;
  };
  activeModel: {
    provider: string;
    model: string;
    baseUrl?: string;
    configured: boolean;
  };
  lspAvailability: {
    typescript: boolean;
    java: boolean;
    go: boolean;
  };
  aiProvider?: AiProviderConfigPayload;
  stackspotTemplates?: {
    agent: StackSpotAgentTemplateItem;
    worker: StackSpotAgentTemplateItem;
  };
}

export interface CitationTarget {
  raw: string;
  repo: string;
  path: string;
  startLine?: number;
  endLine?: number;
}
