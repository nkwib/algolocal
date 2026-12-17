import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconBug,
  IconChevronDown,
  IconChevronUp,
  IconPlaylistAdd,
  IconPlus,
  IconSparkles,
  IconPlayerStop,
  IconTrash,
} from '@tabler/icons-react';
import { useI18n, useTranslation } from '../contexts/I18nContext';
import { useAiConfig } from '../hooks/useAiConfig';
import type { CustomCaseInput, CustomCaseRun } from '../hooks/useWasmExecutor';
import { requestStructuredStream, StreamRequestError } from '../lib/streamRequest';
import { formatOutput } from '../lib/formatOutput';
import { computeCaseResults, referenceStatus } from '../lib/customTests/reference';
import { runReferenceInWorker } from '../lib/execution/problemRunner';
import { loadCustomCases, MAX_CUSTOM_CASES, saveCustomCases } from '../lib/customTests/store';
import { validateCaseInput } from '../lib/customTests/validate';
import {
  activeAfterRemove,
  addCase,
  appendAiCases,
  clampActive,
  clampPanelHeight,
  describeInvalid,
  PANEL_PREFS_KEY,
  parsePanelPrefs,
  removeCase,
  updateCaseInput,
  type AppendAiResult,
  type PanelPrefs,
} from '../lib/customTests/panel';
import type { CustomCase, CustomCaseResult, ReferenceStatus } from '../lib/customTests/types';
import ConsoleOutput from './ConsoleOutput';

type View = 'cases' | 'results';
type TestRow = { input: string; output: string };

export interface TestcasesState {
  enabled: boolean;
  cases: CustomCase[];
  active: number;
  setActive: (index: number) => void;
  view: View;
  setView: (view: View) => void;
  prefs: PanelPrefs;
  setCollapsed: (collapsed: boolean) => void;
  setHeight: (height: number, persist: boolean) => void;
  results: Record<string, CustomCaseResult> | null;
  running: boolean;
  runError: string | null;
  reference: ReferenceStatus | null;
  run: (override?: CustomCase[]) => Promise<void>;
  add: () => void;
  remove: (id: string) => void;
  edit: (id: string, input: string) => void;
  appendAi: (proposals: Array<{ input: string; why?: string }>) => AppendAiResult;
}

function loadPrefs(): PanelPrefs {
  if (typeof window === 'undefined') return parsePanelPrefs(null);
  try {
    return parsePanelPrefs(window.localStorage.getItem(PANEL_PREFS_KEY));
  } catch {
    return parsePanelPrefs(null);
  }
}

function savePrefs(prefs: PanelPrefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PANEL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 隐私模式下写不进去，忽略
  }
}

/**
 * 面板的状态放在 CodeRunner 里：Run 按钮和快捷键在编辑器头部，
 * 它们要能触发运行、切到结果页、展开面板。
 * execute 由 CodeRunner 提供，内部读的是最新代码（ref），异步回调里不会拿到旧代码。
 */
export function useTestcases({
  problem,
  enabled,
  execute,
}: {
  problem: any;
  enabled: boolean;
  execute: (cases: CustomCaseInput[]) => Promise<CustomCaseRun[]>;
}): TestcasesState {
  const [state, setState] = useState<{ problemId: string | null; cases: CustomCase[] }>({
    problemId: null,
    cases: [],
  });
  const [active, setActiveRaw] = useState(0);
  const [view, setView] = useState<View>('cases');
  const [prefs, setPrefs] = useState<PanelPrefs>(() => parsePanelPrefs(null));
  const [results, setResults] = useState<Record<string, CustomCaseResult> | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [reference, setReference] = useState<ReferenceStatus | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const problemRef = useRef(problem);
  problemRef.current = problem;
  const executeRef = useRef(execute);
  executeRef.current = execute;
  const runTokenRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ problemId: string; cases: CustomCase[] } | null>(null);

  useEffect(() => {
    setPrefs(loadPrefs());
  }, []);

  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) saveCustomCases(pending.problemId, pending.cases);
  }, []);

  const commit = useCallback(
    (cases: CustomCase[]) => {
      const problemId = stateRef.current.problemId;
      if (!problemId) return;
      const next = { problemId, cases };
      stateRef.current = next;
      setState(next);
      pendingSaveRef.current = next;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(flushSave, 400);
    },
    [flushSave]
  );

  // 换题：先把上一题没落盘的改动写下去，再载入新题的用例，旧结果全部作废
  useEffect(() => {
    flushSave();
    runTokenRef.current++;
    setResults(null);
    setRunning(false);
    setRunError(null);
    setActiveRaw(0);
    setView('cases');
    if (!enabled) {
      setState({ problemId: null, cases: [] });
      return;
    }
    const next = { problemId: problemRef.current.id as string, cases: loadCustomCases(problemRef.current) };
    stateRef.current = next;
    setState(next);
  }, [problem.id, enabled, flushSave]);

  useEffect(() => () => flushSave(), [flushSave]);

  // 加了正式用例之后 tests 会变，参考解法的可信度要跟着重算（referenceStatus 自带缓存）
  useEffect(() => {
    if (!enabled) {
      setReference(null);
      return;
    }
    let cancelled = false;
    setReference(null);
    referenceStatus(problem, runReferenceInWorker).then((status) => {
      if (!cancelled) setReference(status);
    });
    return () => {
      cancelled = true;
    };
  }, [problem, enabled]);

  const updatePrefs = useCallback((patch: Partial<PanelPrefs>, persist = true) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      if (persist) savePrefs(next);
      return next;
    });
  }, []);

  const setCollapsed = useCallback((collapsed: boolean) => updatePrefs({ collapsed }), [updatePrefs]);
  const setHeight = useCallback(
    (height: number, persist: boolean) => updatePrefs({ height }, persist),
    [updatePrefs]
  );

  const setActive = useCallback((index: number) => {
    setActiveRaw(clampActive(index, stateRef.current.cases.length));
  }, []);

  const run = useCallback(
    async (override?: CustomCase[]) => {
      if (!enabled) return;
      const current = problemRef.current;
      const list = override ?? stateRef.current.cases;
      const runnable = list
        .filter((c) => validateCaseInput(current, c.input).ok)
        .map(({ id, input }) => ({ id, input }));
      const token = ++runTokenRef.current;
      setRunning(true);
      setRunError(null);
      setView('results');
      updatePrefs({ collapsed: false });
      try {
        const runs = await executeRef.current(runnable);
        const computed = await computeCaseResults(current, runs, runReferenceInWorker);
        if (token !== runTokenRef.current) return;
        setResults(Object.fromEntries(computed.map((r) => [r.id, r])));
      } catch (error: any) {
        if (token !== runTokenRef.current) return;
        setRunError(error?.message || String(error));
      } finally {
        if (token === runTokenRef.current) setRunning(false);
      }
    },
    [enabled, updatePrefs]
  );

  const add = useCallback(() => {
    const cases = stateRef.current.cases;
    const next = addCase(cases);
    if (next === cases) return;
    commit(next);
    setActiveRaw(next.length - 1);
    setView('cases');
  }, [commit]);

  const remove = useCallback(
    (id: string) => {
      const cases = stateRef.current.cases;
      const index = cases.findIndex((c) => c.id === id);
      if (index < 0) return;
      const next = removeCase(cases, id);
      commit(next);
      setActiveRaw((prev) => activeAfterRemove(prev, index, next.length));
    },
    [commit]
  );

  const edit = useCallback(
    (id: string, input: string) => commit(updateCaseInput(stateRef.current.cases, id, input)),
    [commit]
  );

  const appendAi = useCallback(
    (proposals: Array<{ input: string; why?: string }>) => {
      const outcome = appendAiCases(stateRef.current.cases, proposals);
      if (outcome.addedIds.length > 0) {
        commit(outcome.cases);
        setActiveRaw(outcome.cases.findIndex((c) => c.id === outcome.addedIds[0]));
      }
      return outcome;
    },
    [commit]
  );

  return {
    enabled,
    cases: state.cases,
    active: clampActive(active, state.cases.length),
    setActive,
    view,
    setView,
    prefs,
    setCollapsed,
    setHeight,
    results,
    running,
    runError,
    reference,
    run,
    add,
    remove,
    edit,
    appendAi,
  };
}

const INFO_NOTE_MS = 6000;

const ADD_ERROR_REASONS = new Set([
  'bad-request',
  'not-found',
  'drill',
  'invalid-input',
  'reference-missing',
  'reference-untrusted',
  'reference-error',
  'duplicate',
  'write-failed',
]);

type AddStatus = { status: 'busy' } | { status: 'done' } | { status: 'error'; message: string };
type GenerateNote = { kind: 'info' | 'error'; text: string } | null;

interface TestcasePanelProps {
  problem: any;
  state: TestcasesState;
  language: string;
  runDisabled: boolean;
  onDebug: (input: string) => void;
  onProblemTestsChanged?: (tests: TestRow[]) => void;
}

function CaseTab({
  label,
  selected,
  dot,
  ai,
  onClick,
}: {
  label: string;
  selected: boolean;
  dot?: string;
  ai?: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton
      onClick={onClick}
      px={10}
      py={3}
      style={{
        borderRadius: 6,
        fontSize: 12,
        whiteSpace: 'nowrap',
        background: selected ? 'var(--mantine-color-default-hover)' : undefined,
        fontWeight: selected ? 600 : 400,
      }}
    >
      <Group gap={5} wrap="nowrap">
        {dot && <Box w={6} h={6} style={{ borderRadius: 3, background: dot }} />}
        <span>{label}</span>
        {ai && (
          <Badge size="xs" variant="light" color="violet">
            AI
          </Badge>
        )}
      </Group>
    </UnstyledButton>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed" mb={2}>
        {label}
      </Text>
      {children}
    </div>
  );
}

export default function TestcasePanel({
  problem,
  state,
  language,
  runDisabled,
  onDebug,
  onProblemTestsChanged,
}: TestcasePanelProps) {
  const { t } = useTranslation();
  const { locale } = useI18n();
  const { config: aiConfig } = useAiConfig();
  const rootRef = useRef<HTMLDivElement>(null);

  const [generating, setGenerating] = useState(false);
  const [note, setNote] = useState<GenerateNote>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [addStatus, setAddStatus] = useState<Record<string, AddStatus>>({});
  const problemIdRef = useRef(problem.id);
  problemIdRef.current = problem.id;

  const { cases, active, view, prefs, results, reference } = state;
  const current = cases[active];
  const collapsed = prefs.collapsed;

  // 信息提示几秒后自动收起，否则在默认高度下会把结果挤出可视区；错误要用户自己关
  useEffect(() => {
    if (note?.kind !== 'info') return;
    const timer = setTimeout(() => setNote(null), INFO_NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  // 换题或卸载时停掉还在流的生成请求，结果不能落到别的题上
  useEffect(() => {
    setNote(null);
    setAddStatus({});
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      setGenerating(false);
    };
  }, [problem.id]);

  const validations = useMemo(
    () => new Map(cases.map((c) => [c.id, validateCaseInput(problem, c.input)])),
    [cases, problem]
  );

  const generate = async () => {
    if (generating) {
      abortRef.current?.abort();
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setNote(null);
    try {
      const data = await requestStructuredStream<{ cases: Array<{ input: string; why: string }>; dropped: number }>(
        '/api/edge-cases',
        {
          problemId: problem.id,
          locale,
          language,
          existingInputs: state.cases.map((c) => c.input),
          config: aiConfig,
        },
        {},
        controller.signal
      );
      if (controller.signal.aborted) return;
      const outcome = state.appendAi(Array.isArray(data?.cases) ? data.cases : []);
      const parts: string[] = [];
      parts.push(
        outcome.addedIds.length > 0
          ? t('testcase.generatedNote', { count: outcome.addedIds.length })
          : t('testcase.generatedNone')
      );
      const skipped = (Number(data?.dropped) || 0) + outcome.duplicates;
      if (skipped > 0) parts.push(t('testcase.droppedNote', { count: skipped }));
      if (outcome.overCap > 0) parts.push(t('testcase.capNote', { count: outcome.overCap, max: MAX_CUSTOM_CASES }));
      setNote({ kind: 'info', text: parts.join(' ') });
      if (outcome.addedIds.length > 0 && !runDisabled) await state.run(outcome.cases);
    } catch (error: any) {
      if (controller.signal.aborted || error?.name === 'AbortError') {
        setNote({ kind: 'info', text: t('testcase.generateStopped') });
      } else {
        const message =
          error instanceof StreamRequestError || error instanceof Error ? error.message : String(error);
        setNote({ kind: 'error', text: message || t('testcase.generateFailed') });
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setGenerating(false);
      }
    }
  };

  // 按「用例 + 输入」记状态：改了输入就是另一条用例，可以再加一次
  const addKey = (caseId: string, input: string) => `${caseId}\n${input}`;

  const addToTests = async (caseId: string, input: string) => {
    const key = addKey(caseId, input);
    setAddStatus((prev) => ({ ...prev, [key]: { status: 'busy' } }));
    const problemId = problem.id;
    try {
      const response = await fetch('/api/add-problem-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemId, input }),
      });
      let data: any = null;
      try {
        data = await response.json();
      } catch {
        // 非 JSON 的错误体，下面按状态码报
      }
      if (!response.ok || !Array.isArray(data?.tests)) {
        const reason = typeof data?.reason === 'string' ? data.reason : '';
        const message = ADD_ERROR_REASONS.has(reason)
          ? t(`testcase.addError.${reason}`)
          : data?.error || `HTTP ${response.status}`;
        throw new Error(message);
      }
      if (problemId !== problemIdRef.current) return;
      onProblemTestsChanged?.(data.tests);
      setAddStatus((prev) => ({ ...prev, [key]: { status: 'done' } }));
    } catch (error: any) {
      if (problemId !== problemIdRef.current) return;
      setAddStatus((prev) => ({
        ...prev,
        [key]: { status: 'error', message: error?.message || String(error) },
      }));
    }
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = rootRef.current?.getBoundingClientRect().height ?? prefs.height;
    const containerHeight = rootRef.current?.parentElement?.clientHeight;
    let latest = startHeight;
    const onMove = (move: PointerEvent) => {
      latest = clampPanelHeight(startHeight + (startY - move.clientY), containerHeight);
      state.setHeight(latest, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      state.setHeight(latest, true);
    };
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const caseLabel = (index: number) => t('testcase.caseN', { n: index + 1 });

  const resultDot = (c: CustomCase): string | undefined => {
    const result = results?.[c.id];
    if (!result) return 'var(--mantine-color-gray-5)';
    if (result.timedOut) return 'var(--mantine-color-orange-6)';
    if (result.passed === true) return 'var(--mantine-color-green-6)';
    if (result.passed === false || result.error) return 'var(--mantine-color-red-6)';
    return 'var(--mantine-color-gray-5)';
  };

  const referenceHint =
    reference === 'missing'
      ? t('testcase.unavailable.no-reference')
      : reference === 'untrusted'
        ? t('testcase.unavailable.reference-untrusted')
        : null;

  const renderTabs = (withResults: boolean) => (
    <Group gap={4} wrap="nowrap" style={{ overflowX: 'auto' }} pb={4}>
      {cases.map((c, index) => {
        const invalid = !validations.get(c.id)?.ok;
        return (
          <CaseTab
            key={c.id}
            label={caseLabel(index)}
            selected={index === active}
            ai={c.source === 'ai'}
            dot={withResults ? resultDot(c) : invalid ? 'var(--mantine-color-red-6)' : undefined}
            onClick={() => state.setActive(index)}
          />
        );
      })}
      {!withResults && (
        <Tooltip label={cases.length >= MAX_CUSTOM_CASES ? t('testcase.maxCases', { max: MAX_CUSTOM_CASES }) : t('testcase.addCase')}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            onClick={state.add}
            disabled={cases.length >= MAX_CUSTOM_CASES}
            aria-label={t('testcase.addCase')}
          >
            <IconPlus size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );

  const renderCases = () => {
    if (!current) {
      return (
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {t('testcase.empty')}
          </Text>
          <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} onClick={state.add}>
            {t('testcase.addCase')}
          </Button>
        </Group>
      );
    }
    const validation = validations.get(current.id);
    const invalidText = validation ? describeInvalid(problem, current.input, validation, t) : null;
    return (
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <Text size="xs" c="dimmed">
              {t('testcase.input')}
            </Text>
            {current.source === 'ai' && (
              <Tooltip label={current.why || t('testcase.aiCase')} multiline w={320} withArrow>
                <Badge size="xs" variant="light" color="violet" style={{ cursor: 'help' }}>
                  {t('testcase.aiCase')}
                </Badge>
              </Tooltip>
            )}
          </Group>
          <Tooltip label={t('testcase.deleteCase')}>
            <ActionIcon
              size="sm"
              variant="subtle"
              color="gray"
              onClick={() => state.remove(current.id)}
              aria-label={t('testcase.deleteCase')}
            >
              <IconTrash size={14} />
            </ActionIcon>
          </Tooltip>
        </Group>
        <Textarea
          key={current.id}
          value={current.input}
          onChange={(event) => state.edit(current.id, event.currentTarget.value)}
          placeholder={problem.tests?.[0]?.input ?? ''}
          autosize
          minRows={2}
          maxRows={10}
          spellCheck={false}
          error={invalidText}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 13 } }}
        />
      </Stack>
    );
  };

  const renderResult = () => {
    if (state.running) {
      return (
        <Group gap="xs">
          <Loader size={14} />
          <Text size="sm">{t('testcase.running')}</Text>
        </Group>
      );
    }
    if (state.runError) {
      return (
        <Alert color="red" p="xs">
          <Code block>{state.runError}</Code>
        </Alert>
      );
    }
    if (!results) {
      return (
        <Text size="sm" c="dimmed">
          {t('testcase.noResults')}
        </Text>
      );
    }
    if (!current) return null;

    const result = results[current.id];
    if (!result) {
      const validation = validations.get(current.id);
      const invalidText = validation ? describeInvalid(problem, current.input, validation, t) : null;
      return (
        <Text size="sm" c="dimmed">
          {invalidText ? t('testcase.notRunInvalid', { reason: invalidText }) : t('testcase.notRun')}
        </Text>
      );
    }

    const add = addStatus[addKey(current.id, result.input)];
    const canAdd = result.expected.kind === 'value' && Boolean(onProblemTestsChanged);
    return (
      <Stack gap={8}>
        <Group gap="xs">
          {result.timedOut && (
            <Badge color="orange" variant="light">
              {t('testcase.timeLimitExceeded')}
            </Badge>
          )}
          {!result.timedOut && result.passed !== null && (
            <Badge color={result.passed ? 'green' : 'red'} variant="light">
              {result.passed ? t('testcase.passed') : t('testcase.failed')}
            </Badge>
          )}
          {!result.timedOut && result.error && result.passed === null && (
            <Badge color="red" variant="light">
              {t('testcase.runtimeError')}
            </Badge>
          )}
          <Text size="xs" c="dimmed">
            {result.executionTime}ms
          </Text>
          {result.input !== current.input && (
            <Text size="xs" c="orange">
              {t('testcase.staleInput')}
            </Text>
          )}
        </Group>
        <Field label={t('testcase.input')}>
          <Code block>{result.input}</Code>
        </Field>
        <Field label={t('testcase.output')}>
          {result.error ? (
            <Code block c="red">
              {result.error}
            </Code>
          ) : (
            <Code block c={result.passed === false ? 'red' : undefined}>
              {formatOutput(result.actual)}
            </Code>
          )}
        </Field>
        <Field label={t('testcase.expected')}>
          {result.expected.kind === 'value' ? (
            <Code block>{formatOutput(result.expected.value)}</Code>
          ) : (
            <Text size="sm" c="dimmed">
              {t('testcase.expectedUnavailable', {
                reason: t(`testcase.unavailable.${result.expected.reason}`),
              })}
            </Text>
          )}
        </Field>
        <ConsoleOutput entries={result.logs} defaultOpen={result.logs.length > 0 && result.passed !== true} />
        <Group gap="xs">
          <Button
            size="compact-xs"
            variant="default"
            leftSection={<IconBug size={12} />}
            onClick={() => onDebug(current.input)}
            disabled={runDisabled}
          >
            {t('testcase.debug')}
          </Button>
          {onProblemTestsChanged && (
            <Tooltip label={t('testcase.addToTestsDisabled')} disabled={canAdd}>
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<IconPlaylistAdd size={12} />}
                onClick={() => addToTests(current.id, result.input)}
                disabled={!canAdd || add?.status === 'busy' || add?.status === 'done'}
                loading={add?.status === 'busy'}
              >
                {t('testcase.addToTests')}
              </Button>
            </Tooltip>
          )}
          {add?.status === 'done' && (
            <Text size="xs" c="green">
              {t('testcase.addedToTests')}
            </Text>
          )}
          {add?.status === 'error' && (
            <Text size="xs" c="red">
              {add.message}
            </Text>
          )}
        </Group>
      </Stack>
    );
  };

  return (
    <Box
      ref={rootRef}
      data-testcase-panel
      style={{
        flex: collapsed ? '0 0 auto' : `0 1 ${prefs.height}px`,
        minHeight: 34,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderTop: '1px solid var(--mantine-color-default-border)',
      }}
    >
      {!collapsed && (
        <div
          onPointerDown={startResize}
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('testcase.resize')}
          style={{ height: 5, cursor: 'row-resize', flexShrink: 0, marginTop: -1 }}
        />
      )}
      <Group gap="xs" px="sm" py={4} wrap="nowrap" style={{ flexShrink: 0 }}>
        <UnstyledButton onClick={() => state.setCollapsed(!collapsed)} aria-expanded={!collapsed}>
          <Group gap={4} wrap="nowrap">
            {collapsed ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            <Text size="sm" fw={600}>
              {t('testcase.title')}
            </Text>
          </Group>
        </UnstyledButton>
        {!collapsed && (
          <SegmentedControl
            size="xs"
            value={view}
            onChange={(value) => state.setView(value as View)}
            data={[
              { value: 'cases', label: t('testcase.cases') },
              { value: 'results', label: t('testcase.results') },
            ]}
          />
        )}
        <Box style={{ flex: 1 }} />
        {referenceHint && (
          <Tooltip label={referenceHint} multiline w={280}>
            <Badge size="xs" variant="light" color="gray" style={{ cursor: 'help' }}>
              {t('testcase.noExpected')}
            </Badge>
          </Tooltip>
        )}
        <Tooltip
          label={t('testcase.maxCases', { max: MAX_CUSTOM_CASES })}
          disabled={generating || cases.length < MAX_CUSTOM_CASES}
        >
          <Button
            size="compact-xs"
            variant="light"
            color={generating ? 'gray' : 'violet'}
            leftSection={generating ? <IconPlayerStop size={12} /> : <IconSparkles size={12} />}
            rightSection={generating ? <Loader size={10} /> : undefined}
            onClick={generate}
            disabled={!generating && cases.length >= MAX_CUSTOM_CASES}
          >
            {generating ? t('testcase.stopGenerating') : t('testcase.generate')}
          </Button>
        </Tooltip>
      </Group>
      {!collapsed && (
        <Box px="sm" pb="sm" style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          {note && (
            <Alert
              color={note.kind === 'error' ? 'red' : 'violet'}
              variant="light"
              p={6}
              mb={6}
              withCloseButton
              onClose={() => setNote(null)}
            >
              <Text size="xs">{note.text}</Text>
            </Alert>
          )}
          {renderTabs(view === 'results')}
          {view === 'cases' ? renderCases() : renderResult()}
        </Box>
      )}
    </Box>
  );
}
