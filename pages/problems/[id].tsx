import { useRouter } from 'next/router';
import Link from 'next/link';
import { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Title, 
  Paper, 
  Text, 
  Badge, 
  Group, 
  Stack, 
  Code,
  Button,
  Collapse,
  Loader,
  Alert,
  Center,
  AppShell,
  Tabs,
  Select
} from '@mantine/core';
import dynamic from 'next/dynamic';
import { IconPlus, IconFileText, IconBulb, IconFlask } from '@tabler/icons-react';
import { useTranslation, useI18n } from '../../src/contexts/I18nContext';
import ConsoleOutput from '../../src/components/ConsoleOutput';
import { AppHeader, HEADER_HEIGHT } from '../../src/components/AppHeader';
import { CodeWithCopy } from '../../src/components/CodeWithCopy';
import MarkdownRenderer from '../../src/components/MarkdownRenderer';
import { appendPracticeAttemptEvent } from '../../src/lib/practiceStats';
import DrillPanel from '../../src/components/DrillPanel';
import { useDrillProgress } from '../../src/hooks/useDrillProgress';
import { getDrillDefinition } from '../../src/lib/drills/definitions';
import { hashCode } from '../../src/lib/drills/hash';
import { recordAttempt, revealAid } from '../../src/lib/drills/store';
import { aidsLocked } from '../../src/lib/drills/gating';
import { useChatDock } from '../../src/hooks/useChatDock';
import ChatToggleButton from '../../src/components/chat/ChatToggleButton';

const CodeRunner = dynamic(() => import('../../src/components/CodeRunner'), { ssr: false });
const AIChatDialog = dynamic(() => import('../../src/components/AIChatDialog'), { ssr: false });

export default function ProblemPage() {
  const router = useRouter();
  const { id } = router.query;
  // 冷复习入口：复习队列的「重做」带上 ?cold=1，打开时不加载、也不覆盖上次的草稿
  const cold = router.query.cold === '1';
  const { t } = useTranslation();
  const { locale } = useI18n();
  const [showSolution, setShowSolution] = useState(false);
  const [problem, setProblem] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<string>('description');
  const [selectedSolutionIndex, setSelectedSolutionIndex] = useState<number>(0);
  // Drill run summary: 每次运行后更新，供 DrillPanel 展示结果说明
  const [drillRun, setDrillRun] = useState<any>(null);

  // Drill 上下文：普通题目没有 drill 字段，下面的所有分支都自动失效
  const drillMeta = problem?.drill as { drillId?: string; stepId?: string } | undefined;
  const drillId = drillMeta?.drillId;
  const drillStepId = drillMeta?.stepId;
  const drillDef = drillId ? getDrillDefinition(drillId) : null;
  const { progress: drillProgress } = useDrillProgress(drillId);
  const drillStepIds = drillDef ? drillDef.steps.map((s) => s.id) : [];
  const drillBudgetSteps = drillDef ? drillDef.steps.filter((s) => s.judge).map((s) => s.id) : [];
  const drillStepState = drillDef && drillStepId ? drillProgress?.steps?.[drillStepId] : null;
  const drillAidLocked = Boolean(drillDef && aidsLocked(drillStepState));
  const dock = useChatDock();
  const { setOpen: setDockOpen } = dock;
  // 锁定的 drill 步骤不能露出停靠的对话
  useEffect(() => {
    if (drillAidLocked) setDockOpen(false);
  }, [drillAidLocked, setDockOpen]);
  
  // Track current code for AI chat context
  const [currentCode, setCurrentCode] = useState<string>('');
  const [codeLanguage, setCodeLanguage] = useState<string>('javascript');

  // 辅助使用情况：粘性到本次题目会话，写进 attempt 事件供徽章统计。
  // 旧事件没有这些字段，读取端按「未知」处理，不会误发「无外援」。
  const usedTraceRef = useRef(false);
  const usedAiRef = useRef(false);
  const solutionViewedRef = useRef(false);
  useEffect(() => {
    usedTraceRef.current = false;
    usedAiRef.current = false;
    solutionViewedRef.current = false;
    // 换题时收起题解，否则上一题展开的状态会带过来、却没记成「看过题解」
    setShowSolution(false);
    // 侧栏同理：开着进新题就不会经过 onOpen，新题的 AI 使用会漏记
    setDockOpen(false);
  }, [id, setDockOpen]);
  
  // Handle code changes from CodeRunner
  const handleCodeChange = useCallback((code: string, language: string) => {
    setCurrentCode(code);
    setCodeLanguage(language);
  }, []);
  
  // 「加入正式用例」之后就地更新题目，下一次 Submit 会跑到新用例
  const handleProblemTestsChanged = useCallback((tests: Array<{ input: string; output: string }>) => {
    setProblem((prev: any) => (prev ? { ...prev, tests } : prev));
  }, []);

  // Resizable split pane state
  const [leftWidth, setLeftWidth] = useState(30); // percentage - default 30% for problem & results, 70% for code editor
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Resizable split pane handlers
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isDragging || !containerRef.current) return;
    
    const containerRect = containerRef.current.getBoundingClientRect();
    const newLeftWidth = ((e.clientX - containerRect.left) / containerRect.width) * 100;
    
    // Constrain between 20% and 80%
    const clampedWidth = Math.max(20, Math.min(80, newLeftWidth));
    setLeftWidth(clampedWidth);
  }, [isDragging]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
  }, []);

  useEffect(() => {
    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    } else {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging, handleMouseMove, handleMouseUp]);

  useEffect(() => {
    if (!id) return;

    const fetchProblem = async () => {
      try {
        const response = await fetch('/api/problems');
        if (!response.ok) {
          throw new Error('Failed to fetch problems');
        }
        const problems = await response.json();
        const foundProblem = problems.find((p: any) => p.id === id);
        
        if (!foundProblem) {
          throw new Error('Problem not found');
        }
        
        setProblem(foundProblem);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load problem');
      } finally {
        setLoading(false);
      }
    };

    fetchProblem();
  }, [id]);

  useEffect(() => {
    setDrillRun(null);
  }, [id]);
  
  if (loading) {
    return (
      <AppShell header={{ height: HEADER_HEIGHT }} padding={{ base: 'sm', md: 'md' }}>
        <AppHeader backHref="/" />
        <AppShell.Main>
          <Center style={{ minHeight: '60vh' }}>
            <Stack align="center" gap="md">
              <Loader size="md" />
              <Text size="sm" c="dimmed">{t('common.loading')}</Text>
            </Stack>
          </Center>
        </AppShell.Main>
      </AppShell>
    );
  }

  if (error || !problem) {
    return (
      <AppShell header={{ height: HEADER_HEIGHT }} padding={{ base: 'sm', md: 'md' }}>
        <AppHeader backHref="/" />
        <AppShell.Main>
          <Center style={{ minHeight: '60vh' }}>
            <Alert color="red" title={t('common.error')} maw={480}>
              {error || 'Problem not found'}
            </Alert>
          </Center>
        </AppShell.Main>
      </AppShell>
    );
  }

  const getDifficultyColor = (difficulty: string) => {
    switch (difficulty) {
      case 'Easy': return 'green';
      case 'Medium': return 'yellow';
      case 'Hard': return 'red';
      default: return 'gray';
    }
  };
  
  // Format output results
  const formatOutput = (value: any): string => {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    if (typeof value === 'string') return `"${value}"`;
    if (typeof value === 'number') return `${value}`;
    if (typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) {
      return `[${value.map(formatOutput).join(',')}]`;
    }
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    }
    return String(value);
  };
  
  const handleTestResult = (result: any) => {
    setTestResult(result);
    // Auto-switch to results tab when test results are received
    if (result && result.status !== 'running') {
      setActiveTab('results');
    }

    if (result && result.status !== 'running' && Array.isArray(result.results)) {
      const passedTests = typeof result.passed === 'number' ? result.passed : 0;
      const totalTests = typeof result.total === 'number' ? result.total : result.results.length;
      const allPassed = totalTests > 0 && passedTests === totalTests;

      // Drill 题的运行只写 drill 进度，不写练习统计：
      // 普通练习的 Stats 聚合保持不变
      if (problem?.drill && drillDef && drillStepId && drillId) {
        const outcomes: Record<string, boolean> = {};
        (problem.tests || []).forEach((test: any, index: number) => {
          const label = test?.label;
          if (!label) return;
          const passed = result.results[index]?.passed === true;
          outcomes[label] = label in outcomes ? outcomes[label] && passed : passed;
        });
        recordAttempt(drillId, drillStepIds, drillStepId, {
          codeHash: hashCode(currentCode || ''),
          passedCases: passedTests,
          totalCases: totalTests,
          allPassed,
          outcomes,
        }, drillBudgetSteps);
        setDrillRun({ outcomes, allPassed, passedCases: passedTests, totalCases: totalTests });
        return;
      }

      // Record practice stats (client-side only)
      appendPracticeAttemptEvent({
        problemId: String(id),
        language: codeLanguage || 'javascript',
        totalTests,
        passedTests,
        allPassed,
        totalExecutionTimeMs: result.performance?.totalExecutionTime,
        traceOpened: usedTraceRef.current,
        aiUsed: usedAiRef.current,
        solutionViewed: solutionViewedRef.current,
        coldResolve: cold,
      });
    }
  };
  
  const renderTestResult = (result: any) => {
    if (result.status === 'running') {
      return (
        <Alert color="blue">
          {t('codeRunner.runningTests')}
        </Alert>
      );
    }
    
    if (result.error) {
      return (
        <Alert color="red" title={t('codeRunner.runError')}>
          <Code block>{result.error}</Code>
        </Alert>
      );
    }
    
    if (result.results) {
      const passedTests = result.passed || 0;
      const totalTests = result.total || result.results.length;
      const allPassed = passedTests === totalTests;
      
      return (
        <Stack gap={10}>
          <Group justify="space-between">
            <Badge 
              color={allPassed ? 'green' : 'red'} 
              variant="filled"
            >
              {passedTests}/{totalTests} {t('codeRunner.passed')}
            </Badge>
          </Group>
          
          {/* Performance Information */}
          {result.performance && (
            <Paper p="sm" withBorder style={{ background: 'var(--app-surface-muted)' }}>
              <Group justify="space-between">
                <div>
                  <Text size="xs" c="dimmed">{t('codeRunner.totalExecutionTime')}:</Text>
                  <Text size="sm" fw={500}>{result.performance.totalExecutionTime}ms</Text>
                </div>
                <div>
                  <Text size="xs" c="dimmed">{t('codeRunner.averageTime')}:</Text>
                  <Text size="sm" fw={500}>{result.performance.averageExecutionTime}ms</Text>
                </div>
                <div>
                  <Text size="xs" c="dimmed">{t('codeRunner.memoryUsed')}:</Text>
                  <Text size="sm" fw={500}>{result.performance.memoryUsage.heapUsed}MB</Text>
                </div>
                <div>
                  <Text size="xs" c="dimmed">{t('codeRunner.totalMemory')}:</Text>
                  <Text size="sm" fw={500}>{result.performance.memoryUsage.rss}MB</Text>
                </div>
              </Group>
            </Paper>
          )}
          
          <Stack gap={8}>
            {result.results.map((testResult: any, index: number) => (
              <Paper key={index} p="sm" withBorder>
                <Group justify="space-between" mb={5}>
                  <Text size="sm" fw={500}>
                    {t('codeRunner.testCase')} {index + 1}
                  </Text>
                  <Badge 
                    color={testResult.passed ? 'green' : testResult.timedOut ? 'orange' : 'red'}
                    variant="light"
                    size="sm"
                  >
                    {testResult.passed
                      ? t('codeRunner.passed')
                      : testResult.timedOut
                        ? t('codeRunner.timeLimitExceeded')
                        : t('codeRunner.failed')}
                  </Badge>
                </Group>
                
                <Stack gap={5}>
                  <div>
                    <Text size="xs" c="dimmed">{t('codeRunner.input')}:</Text>
                    <Code>{testResult.input}</Code>
                  </div>
                  <div>
                    <Text size="xs" c="dimmed">{t('codeRunner.expected')}:</Text>
                    <Code>{formatOutput(testResult.expected)}</Code>
                  </div>
                  <div>
                    <Text size="xs" c="dimmed">{t('codeRunner.actual')}:</Text>
                    <Code color={testResult.passed ? undefined : 'red'}>
                      {testResult.actual === null ? 'null' : 
                       testResult.actual === undefined ? 'undefined' : 
                       formatOutput(testResult.actual)}
                    </Code>
                  </div>
                  {testResult.error && (
                    <div>
                      <Text size="xs" c="red">{t('common.error')}:</Text>
                      <Code c="red">{testResult.error}</Code>
                    </div>
                  )}
                  {testResult.executionTime !== undefined && (
                    <div>
                      <Text size="xs" c="dimmed">{t('codeRunner.executionTime')}: {testResult.executionTime}ms</Text>
                    </div>
                  )}
                  <ConsoleOutput
                    entries={testResult.logs || []}
                    truncated={testResult.logsTruncated}
                    defaultOpen={!testResult.passed}
                    maxHeight={160}
                  />
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Stack>
      );
    }
    
    return (
      <Code block>
        {JSON.stringify(result, null, 2)}
      </Code>
    );
  };
  
  return (
    <AppShell
      header={{ height: HEADER_HEIGHT }}
      aside={drillAidLocked ? undefined : dock.aside}
      transitionDuration={dock.dragging ? 0 : undefined}
      padding="0"
    >
      {/* Header with title and controls */}
      <AppHeader
        backHref="/"
        title={problem.title[locale as keyof typeof problem.title] || problem.title.zh}
        actions={
          <Group gap="xs" wrap="nowrap">
            {!drillAidLocked && (
              <ChatToggleButton
                label={t('aiChat.title')}
                onOpen={() => {
                  usedAiRef.current = true;
                  if (problem?.drill && drillId && drillStepId) revealAid(drillId, drillStepIds, drillStepId);
                }}
              />
            )}
            <Button
              component={Link}
              href="/add-problem"
              variant="light"
              size="xs"
              leftSection={<IconPlus size={14} />}
              visibleFrom="sm"
            >
              {t('homepage.addProblem')}
            </Button>
          </Group>
        }
      />

      {/* Main content with resizable split panes */}
      <AppShell.Main>
        <div
          ref={containerRef}
          style={{
            display: 'flex',
            height: `calc(100vh - ${HEADER_HEIGHT}px)`,
            overflow: 'hidden'
          }}
        >
          {/* Left Panel - Tabbed Content */}
          <div
            style={{
              width: `${leftWidth}%`,
              minWidth: '300px',
              maxWidth: '80%',
              overflow: 'hidden',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column'
            }}
          >
            {/* Problem Title and Metadata */}
            <Paper p="md" withBorder mb="md" radius="lg">
              <Title order={3} mb={10}>
                {problem.title[locale as keyof typeof problem.title] || problem.title.zh}
              </Title>
              <Group gap={6} wrap="wrap">
                <Badge
                  color={getDifficultyColor(problem.difficulty)}
                  variant="light"
                  size="sm"
                  leftSection={
                    <span
                      style={{
                        display: 'inline-block',
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: `var(--mantine-color-${getDifficultyColor(problem.difficulty)}-filled)`,
                      }}
                    />
                  }
                >
                  {t(`homepage.difficulty.${problem.difficulty}`)}
                </Badge>
                {problem.tags?.map((tag: string) => (
                  <Badge key={tag} color="gray" variant="light" size="sm">
                    {t(`tags.${tag}`) !== `tags.${tag}` ? t(`tags.${tag}`) : tag}
                  </Badge>
                ))}
              </Group>
            </Paper>
            
            {/* Drill shell: 只在 drill 题上渲染，普通题目保持不变 */}
            {drillDef && drillId && drillStepId && (
              <DrillPanel
                drillId={drillId}
                stepId={drillStepId}
                progress={drillProgress}
                latestRun={drillRun}
                currentCode={currentCode}
                codeLanguage={codeLanguage}
              />
            )}
            
            {/* Tabs Container */}
            <div style={{ flex: 1, overflow: 'hidden' }}>
              <Tabs value={activeTab} onChange={(value) => value && setActiveTab(value)} style={{ height: '100%' }}>
                <Tabs.List>
                  <Tabs.Tab value="description" leftSection={<IconFileText size={15} />}>
                    {t('problemPage.description')}
                  </Tabs.Tab>
                  <Tabs.Tab value="solution" leftSection={<IconBulb size={15} />}>
                    {t('problemPage.solution')}
                  </Tabs.Tab>
                  <Tabs.Tab value="results" leftSection={<IconFlask size={15} />}>
                    {t('codeRunner.testResults')}
                  </Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel value="description" style={{ height: 'calc(100% - 40px)', overflow: 'auto', padding: '16px 0' }}>
                  <Stack gap="lg">
                    {/* Problem Description */}
                    <Paper p="lg" withBorder radius="lg">
                      <MarkdownRenderer 
                        content={problem.description[locale as keyof typeof problem.description] || problem.description.zh}
                      />
                    </Paper>
                    
                    {/* Examples */}
                    {problem.examples && (
                      <Paper p="lg" withBorder radius="lg">
                        <Group gap={8} mb={15}>
                          <IconBulb size={18} />
                          <Title order={4}>{t('problemPage.examples')}</Title>
                        </Group>
                        <Stack gap={15}>
                          {problem.examples.map((example: any, index: number) => (
                            <div key={index}>
                              <Text size="sm" fw={500} mb={5}>
                                {t('problemPage.example')} {index + 1}:
                              </Text>
                              <pre style={{
                                backgroundColor: 'var(--app-surface-muted)',
                                border: '1px solid var(--app-border)',
                                borderRadius: '8px',
                                padding: '12px',
                                fontFamily: 'var(--mantine-font-family-monospace)',
                                fontSize: '13px',
                                lineHeight: 1.7,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                margin: 0
                              }}>
                                {t('problemPage.input')}: {example.input}
                                {'\n'}
                                {t('problemPage.output')}: {example.output}
                              </pre>
                            </div>
                          ))}
                        </Stack>
                      </Paper>
                    )}

                  </Stack>
                </Tabs.Panel>

                <Tabs.Panel value="solution" style={{ height: 'calc(100% - 40px)', overflow: 'auto', padding: '16px 0' }}>
                  {problem.solutions && problem.solutions.length > 0 ? (
                    <Paper p="lg" withBorder radius="lg">
                      <Group justify="space-between" align="center" mb={15}>
                        {problem.solutions.length > 1 && (
                          <Select
                            value={selectedSolutionIndex.toString()}
                            onChange={(value) => value && setSelectedSolutionIndex(parseInt(value))}
                            data={problem.solutions.map((solution: any, index: number) => ({
                              value: index.toString(),
                              label: solution.title?.[locale] || solution.title?.zh || `${t('problemPage.solution')} ${index + 1}`
                            }))}
                            size="sm"
                            style={{ minWidth: 200 }}
                          />
                        )}
                        {drillAidLocked ? (
                          <Text size="sm" c="dimmed">
                            {t('drills.solutionLocked')}
                          </Text>
                        ) : (
                        <Button 
                          variant="light" 
                          size="sm"
                          onClick={() => {
                            if (problem?.drill && drillId && drillStepId) {
                              revealAid(drillId, drillStepIds, drillStepId);
                            }
                            if (!showSolution) solutionViewedRef.current = true;
                            setShowSolution(!showSolution);
                          }}
                        >
                          {showSolution ? t('problemPage.hideSolution') : t('problemPage.showSolution')}
                        </Button>
                        )}
                      </Group>
                      
                      <Collapse expanded={showSolution}>
                        {problem.solutions[selectedSolutionIndex]?.content ? (
                          <MarkdownRenderer 
                            content={(
                              problem.solutions[selectedSolutionIndex].content[locale as 'en' | 'zh'] ||
                              problem.solutions[selectedSolutionIndex].content.zh ||
                              problem.solutions[selectedSolutionIndex].content.en ||
                              ''
                            )}
                          />
                        ) : problem.solution?.js ? (
                          <CodeWithCopy code={problem.solution.js} />
                        ) : (
                          <Text size="sm" c="dimmed" ta="center" py="xl">
                            {t('problemPage.noSolutions')}
                          </Text>
                        )}
                      </Collapse>
                      
                      {!showSolution && !drillAidLocked && (
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          {t('problemPage.solutionHidden')}
                        </Text>
                      )}
                    </Paper>
                  ) : problem.solution?.js ? (
                    <Paper p="lg" withBorder radius="lg">
                      <Group justify="flex-end" align="center" mb={15}>
                        {drillAidLocked ? (
                          <Text size="sm" c="dimmed">
                            {t('drills.solutionLocked')}
                          </Text>
                        ) : (
                        <Button 
                          variant="light" 
                          size="sm"
                          onClick={() => {
                            if (problem?.drill && drillId && drillStepId) {
                              revealAid(drillId, drillStepIds, drillStepId);
                            }
                            if (!showSolution) solutionViewedRef.current = true;
                            setShowSolution(!showSolution);
                          }}
                        >
                          {showSolution ? t('problemPage.hideSolution') : t('problemPage.showSolution')}
                        </Button>
                        )}
                      </Group>
                      <Collapse expanded={showSolution}>
                        <CodeWithCopy code={problem.solution.js} />
                      </Collapse>
                      {!showSolution && !drillAidLocked && (
                        <Text size="sm" c="dimmed" ta="center" py="xl">
                          {t('problemPage.solutionHidden')}
                        </Text>
                      )}
                    </Paper>
                  ) : (
                    <Paper p="lg" withBorder radius="lg">
                      <Center py="xl">
                        <Text size="md" c="dimmed">
                          {t('problemPage.noSolutions')}
                        </Text>
                      </Center>
                    </Paper>
                  )}
                </Tabs.Panel>

                <Tabs.Panel value="results" style={{ height: 'calc(100% - 40px)', overflow: 'auto', padding: '16px 0' }}>
                  {testResult ? (
                    <Paper p="lg" withBorder radius="lg">
                      <div style={{ maxHeight: '100%', overflow: 'auto' }}>
                        {renderTestResult(testResult)}
                      </div>
                    </Paper>
                  ) : (
                    <Paper p="lg" withBorder radius="lg">
                      <Center py="xl">
                        <Text size="md" c="dimmed">
                          {t('codeRunner.noResults')}
                        </Text>
                      </Center>
                    </Paper>
                  )}
                </Tabs.Panel>
              </Tabs>
            </div>
          </div>
          
          {/* Resizable Divider */}
          <div
            className="app-resizer"
            data-dragging={isDragging || undefined}
            onMouseDown={handleMouseDown}
            role="separator"
            aria-orientation="vertical"
          />


          {/* Right Panel - Code Editor */}
          <div
            style={{
              width: `${100 - leftWidth}%`,
              minWidth: '300px',
              maxWidth: '80%',
              height: '100%',
              overflow: 'hidden',
              padding: '16px',
              display: 'flex',
              flexDirection: 'column'
            }}
          >
            {cold && (
              <Alert color="indigo" variant="light" mb="sm" p="xs" title={t('coldResolve.title')}>
                <Text size="xs">
                  {t('coldResolve.body')}{' '}
                  <Link href={`/problems/${problem.id}`}>{t('coldResolve.backToWarm')}</Link>
                </Text>
              </Alert>
            )}
            <div style={{ flex: 1, height: '100%' }}>
              <CodeRunner 
                problem={problem} 
                onTestResult={handleTestResult}
                showResults={false}
                onCodeChange={handleCodeChange}
                disableAiSolution={drillAidLocked}
                cold={cold}
                showTestcases
                onProblemTestsChanged={handleProblemTestsChanged}
                onTraceOpened={() => { usedTraceRef.current = true; }}
                onAiSolutionUsed={() => { usedAiRef.current = true; }}
                onAiAssistUsed={
                  problem?.drill && drillId && drillStepId
                    ? () => revealAid(drillId, drillStepIds, drillStepId)
                    : undefined
                }
              />
            </div>
          </div>
        </div>
      </AppShell.Main>
      
      {/* AI 对话：drill 步骤在首次尝试前锁定；页头按钮打开即视为使用辅助（粘性曝光） */}
      {!drillAidLocked && (
        <AIChatDialog problem={problem} currentCode={currentCode} codeLanguage={codeLanguage} />
      )}
    </AppShell>
  );
}
