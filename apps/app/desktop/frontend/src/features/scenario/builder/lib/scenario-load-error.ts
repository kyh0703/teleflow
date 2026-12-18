export type ScenarioLoadErrorCause =
  | 'missing-scenario'
  | 'invalid-flow-data'
  | 'runtime-unavailable'
  | 'storage-failure'
  | 'unknown';

export interface ScenarioLoadErrorContext {
  scenarioId?: string | null;
  scenarioName?: string | null;
  timestamp?: Date;
}

export interface ScenarioLoadErrorDetails {
  cause: ScenarioLoadErrorCause;
  title: string;
  description: string;
  diagnostics: string;
}

function getErrorName(error: unknown): string {
  if (error instanceof Error && error.name) {
    return error.name;
  }

  if (typeof error === 'object' && error && 'name' in error && typeof error.name === 'string') {
    return error.name;
  }

  return typeof error;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === 'object' && error && 'message' in error && typeof error.message === 'string') {
    return error.message.trim() || String(error);
  }

  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }

  return String(error);
}

function getErrorStack(error: unknown): string {
  if (error instanceof Error && error.stack) {
    return error.stack;
  }

  if (typeof error === 'object' && error && 'stack' in error && typeof error.stack === 'string') {
    return error.stack;
  }

  return '';
}

function classifyScenarioLoadError(error: unknown): ScenarioLoadErrorCause {
  if (error instanceof SyntaxError) {
    return 'invalid-flow-data';
  }

  const message = getErrorMessage(error).toLowerCase();

  if (
    message.includes('wails') ||
    message.includes('runtime') ||
    message.includes('binding') ||
    message.includes('call.byid') ||
    message.includes('not initialized')
  ) {
    return 'runtime-unavailable';
  }

  if (
    message.includes('scenario load returned no scenario') ||
    message.includes('scenario not found') ||
    message.includes('no rows in result set') ||
    message.includes('sql: no rows') ||
    message.includes('not found') ||
    message.includes('no scenario')
  ) {
    return 'missing-scenario';
  }

  if (
    message.includes('database') ||
    message.includes('sqlite') ||
    message.includes('permission') ||
    message.includes('denied') ||
    message.includes('locked') ||
    message.includes('readonly') ||
    message.includes('read-only') ||
    message.includes('no such file')
  ) {
    return 'storage-failure';
  }

  return 'unknown';
}

function getUserMessage(cause: ScenarioLoadErrorCause): Pick<ScenarioLoadErrorDetails, 'title' | 'description'> {
  switch (cause) {
    case 'missing-scenario':
      return {
        title: 'Scenario not found',
        description: 'The scenario may have been deleted, renamed, or opened from an unavailable link.',
      };
    case 'invalid-flow-data':
      return {
        title: 'Scenario data could not be read',
        description: 'The saved flow data is not valid JSON or does not match the expected scenario format.',
      };
    case 'runtime-unavailable':
      return {
        title: 'App runtime is not available',
        description: 'The desktop bridge did not respond. Restart the app or reopen the scenario after the runtime is ready.',
      };
    case 'storage-failure':
      return {
        title: 'Scenario storage could not be read',
        description: 'The local scenario database or file storage returned an error while loading this scenario.',
      };
    default:
      return {
        title: 'Scenario could not be loaded',
        description: 'An unexpected error stopped TeleFlow from opening this scenario.',
      };
  }
}

function formatDiagnostics(error: unknown, cause: ScenarioLoadErrorCause, context: ScenarioLoadErrorContext): string {
  const timestamp = (context.timestamp ?? new Date()).toISOString();
  const stack = getErrorStack(error);
  const lines = [
    'TeleFlow scenario load diagnostics',
    `timestamp: ${timestamp}`,
    `cause: ${cause}`,
    `scenario_id: ${context.scenarioId ?? 'none'}`,
    `scenario_name: ${context.scenarioName ?? 'none'}`,
    `error_name: ${getErrorName(error)}`,
    `error_message: ${getErrorMessage(error)}`,
  ];

  if (stack) {
    lines.push('error_stack:', stack);
  }

  return lines.join('\n');
}

export function buildScenarioLoadErrorDetails(
  error: unknown,
  context: ScenarioLoadErrorContext = {}
): ScenarioLoadErrorDetails {
  const cause = classifyScenarioLoadError(error);
  const message = getUserMessage(cause);

  return {
    cause,
    ...message,
    diagnostics: formatDiagnostics(error, cause, context),
  };
}
