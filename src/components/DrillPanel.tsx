/**
 * 题目页里的 drill 外壳：步骤条、提示解锁、结果说明、预算 judge 和下一步。
 *
 * 不改变普通题目的任何行为：只有当 problem.drill 存在时才挂载本组件。
 * 辅助的解锁规则统一走 lib/drills/gating.ts，提示解锁与预算结果写入 store，
 * 组件本身通过 useDrillProgress 的事件重新拿到最新进度。
 */
import Link from 'next/link';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconBulb, IconRun, IconScale } from '@tabler/icons-react';
import { useI18n, useTranslation } from '../contexts/I18nContext';
import { transpileTypeScript } from '../hooks/useWasmExecutor';
import { getDrillDefinition } from '../lib/drills/definitions';
import { aidsLocked, describeOutcome } from '../lib/drills/gating';
import { hashCode } from '../lib/drills/hash';
import { runBudgetJudge, BudgetJudgeResult } from '../lib/drills/judge';
import { recordBudgetResult, recordHint } from '../lib/drills/store';
import type { DrillProgress } from '../lib/drills/types';

export interface DrillRunSummary {
  outcomes: Record<string, boolean>;
  allPassed: boolean;
  passedCases: number;
  totalCases: number;
}

interface DrillPanelProps {
  drillId: string;
  stepId: string;
  progress: DrillProgress | null;
  latestRun: DrillRunSummary | null;
  /** judge 步骤需要当前源码与语言。 */
  currentCode: string;
  codeLanguage: string;
}

export default function DrillPanel({
  drillId,
  stepId,
  progress,
  latestRun,
  currentCode,
  codeLanguage,
}: DrillPanelProps) {
  const { t } = useTranslation();
  const { locale } = useI18n();
  const [judgeBusy, setJudgeBusy] = useState(false);
  // 题目页在步骤之间跳转时复用同一个组件实例：结果记下所属步骤，换步后不显示上一步的结果
  const runKey = `${drillId}:${stepId}`;
  const [judgeRun, setJudgeRun] = useState<{ key: string; result: BudgetJudgeResult } | null>(null);
  const judgeResult = judgeRun?.key === runKey ? judgeRun.result : null;

  const def = getDrillDefinition(drillId);
  if (!def) return null;

  const step = def.steps.find((s) => s.id === stepId);
  if (!step) return null;

  const stepIds = def.steps.map((s) => s.id);
  const budgetSteps = def.steps.filter((s) => s.judge).map((s) => s.id);
  const stepState = progress?.steps?.[stepId] ?? null;
  const locked = aidsLocked(stepState);
  const hints = step.hints ?? [];
  const hintsRevealed = stepState?.hintsRevealed ?? 0;
  const isTransfer = step.id === 'transfer';
  const isTransferMiss =
    isTransfer &&
    Boolean(
      stepState &&
        stepState.attempts.length > 0 &&
        !stepState.stepPassedAt &&
        latestRun &&
        !latestRun.allPassed
    );

  const labelChips = latestRun ? describeOutcome(latestRun.outcomes) : [];

  let outcomeMessage: string | null = null;
  if (latestRun) {
    if (latestRun.allPassed) {
      outcomeMessage = isTransfer ? t('drills.transferPassed') : t('drills.outcomeClean');
    } else if (latestRun.outcomes.reachable === true && latestRun.outcomes.shortest === false) {
      outcomeMessage = t('drills.outcomePatternMiss');
    } else {
      outcomeMessage = t('drills.outcomeMixed');
    }
  }

  const handleRunBudget = async () => {
    if (!step.judge || judgeBusy) return;
    setJudgeBusy(true);
    try {
      // judge 的执行边界只接受 JS：TypeScript 先走应用自己的转译器
      let source = currentCode;
      if (codeLanguage === 'typescript') {
        source = await transpileTypeScript(source);
      }
      const result = await runBudgetJudge(source, step.judge.seed);
      recordBudgetResult(
        drillId,
        stepIds,
        stepId,
        {
          measured: result.measured,
          limit: result.limit,
          ok: result.ok,
          correct: result.correct,
          codeHash: hashCode(currentCode || ''),
        },
        budgetSteps
      );
      setJudgeRun({ key: runKey, result });
    } catch (error: any) {
      setJudgeRun({
        key: runKey,
        result: {
          correct: false,
          oracle: -1,
          answer: null,
          measured: 0,
          limit: 0,
          ok: false,
          error: error?.message || String(error),
        },
      });
    } finally {
      setJudgeBusy(false);
    }
  };

  const storedBudget = stepState?.budget.last ?? null;
  const displayJudgeResult =
    judgeResult ?? (storedBudget ? { ...storedBudget, oracle: 0, answer: null, error: null } : null);

  const nextStep = stepState?.stepPassedAt ? def.steps.find((s) => s.order > step.order) : null;
  const title = def.title[locale === 'zh' ? 'zh' : 'en'];

  return (
    <Paper p="md" withBorder mb="md" radius="lg">
      <Group justify="space-between" align="center" mb="xs">
        <Title order={5}>{title}</Title>
        <Badge variant="light" color={def.kind === 'stretch' ? 'orange' : 'violet'}>
          {t('drills.stepOf3', { n: step.order, name: t(`drills.stepName.${step.id}`) })}
        </Badge>
      </Group>

      <Group gap={6} mb="md">
        {def.steps.map((s) => {
          const passed = Boolean(progress?.steps?.[s.id]?.stepPassedAt);
          const current = s.id === stepId && !passed;
          return (
            <Badge
              key={s.id}
              component={Link}
              href={`/problems/${s.problemId}`}
              variant={passed ? 'filled' : 'light'}
              color={passed ? 'green' : current ? 'blue' : 'gray'}
              style={{ cursor: 'pointer', textDecoration: 'none' }}
            >
              {t('drills.stepShort', { n: s.order, name: t(`drills.stepName.${s.id}`) })}
            </Badge>
          );
        })}
      </Group>

      {labelChips.length > 0 && (
        <Group gap={6} mb="xs">
          {labelChips.map(({ label, passed }) => (
            <Badge key={label} variant="outline" color={passed ? 'green' : 'red'} size="sm">
              {t(`drills.label.${label}`)}: {passed ? t('codeRunner.passed') : t('codeRunner.failed')}
            </Badge>
          ))}
        </Group>
      )}

      {!latestRun && (
        <Text size="sm" c="dimmed" mb="xs">
          {t('drills.runToStart')}
        </Text>
      )}

      {outcomeMessage && (
        <Alert color={latestRun?.allPassed ? 'green' : 'blue'} variant="light" mb="xs">
          <Text size="sm">{outcomeMessage}</Text>
          {stepState?.completedMode === 'assisted' && latestRun?.allPassed && (
            <Text size="xs" c="dimmed" mt={4}>
              {t('drills.outcomeAssistedNote')}
            </Text>
          )}
        </Alert>
      )}

      {isTransferMiss && (
        <Alert color="orange" variant="light" mb="xs">
          <Text size="sm">{t('drills.transferMiss')}</Text>
        </Alert>
      )}

      {step.judge && (
        <Paper p="xs" withBorder mb="xs" style={{ background: 'var(--app-surface-muted)' }}>
          <Group gap={6} mb={4}>
            <ThemeIcon size="sm" variant="light" color="teal">
              <IconScale size={12} />
            </ThemeIcon>
            <Text size="sm" fw={600}>
              {t('drills.judge.gateTitle')}
            </Text>
          </Group>
          {displayJudgeResult ? (
            <Stack gap={4} mb={6}>
              {displayJudgeResult.ok ? (
                <Alert color="green" variant="light" p="xs">
                  <Text size="xs">
                    {t('drills.judge.resultOk', {
                      measured: displayJudgeResult.measured,
                      limit: displayJudgeResult.limit,
                    })}
                  </Text>
                </Alert>
              ) : (
                <Alert color="yellow" variant="light" p="xs">
                  <Text size="xs">
                    {displayJudgeResult.error
                      ? t('drills.judge.resultError', { error: displayJudgeResult.error })
                      : displayJudgeResult.correct === false
                        ? t('drills.judge.resultWrong')
                        : t('drills.judge.resultOver', {
                            measured: displayJudgeResult.measured,
                            limit: displayJudgeResult.limit,
                          })}
                  </Text>
                </Alert>
              )}
              {stepState?.budget.passedAt && (
                <Badge variant="filled" color="green" size="sm">
                  {t('drills.judge.passedBadge')}
                </Badge>
              )}
            </Stack>
          ) : (
            <Text size="xs" c="dimmed" mb={6}>
              {t('drills.judge.explain')}
            </Text>
          )}
          <Button
            size="xs"
            variant="light"
            color="teal"
            leftSection={
              judgeBusy ? <Loader size={12} color="white" /> : <IconScale size={12} />
            }
            onClick={handleRunBudget}
            disabled={judgeBusy}
          >
            {judgeBusy ? t('drills.judge.running') : t('drills.judge.runButton')}
          </Button>
        </Paper>
      )}

      {hints.length > 0 && (
        <Stack gap="xs" mb="xs">
          <Group gap={6}>
            <ThemeIcon size="sm" variant="light" color="yellow">
              <IconBulb size={12} />
            </ThemeIcon>
            <Text size="sm" fw={600}>
              {t('drills.hintsTitle')}
            </Text>
          </Group>
          {locked ? (
            <Text size="xs" c="dimmed">
              {t('drills.hintLocked')}
            </Text>
          ) : (
            <>
              {hints.slice(0, hintsRevealed).map((hint, index) => (
                <Paper key={index} p="xs" withBorder style={{ background: 'var(--app-surface-muted)' }}>
                  <Text size="xs" c="dimmed" mb={2}>
                    {t('drills.hintNumber', { n: index + 1 })}
                  </Text>
                  <Text size="sm">{hint[locale === 'zh' ? 'zh' : 'en']}</Text>
                </Paper>
              ))}
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  {t('drills.hintNote')}
                </Text>
                {hintsRevealed < hints.length && (
                  <Button
                    size="xs"
                    variant="light"
                    color="yellow"
                    onClick={() => recordHint(drillId, stepIds, stepId)}
                  >
                    {t('drills.revealHint', { n: hintsRevealed + 1 })}
                  </Button>
                )}
              </Group>
            </>
          )}
        </Stack>
      )}

      {nextStep && (
        <Group justify="flex-end">
          <Button
            component={Link}
            href={`/problems/${nextStep.problemId}`}
            size="sm"
            leftSection={<IconRun size={14} />}
          >
            {t('drills.continueTo', { name: t(`drills.stepName.${nextStep.id}`) })}
          </Button>
        </Group>
      )}
    </Paper>
  );
}
