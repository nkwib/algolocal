/**
 * Stats 页上的「生成我的下一个练习」卡片（PR2：两条 drill）。
 *
 * 纯客户端：读 drill-progress-v1 和 practice-attempt-events-v1（只读），
 * 用确定性推荐器算出下一个 drill，展示理由、步骤状态、
 * 继续 / 开始 / 跳过三个动作。传统统计在这里只作话题线索与 stretch 证据，
 * 绝不当作诊断。
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconFlame, IconPlayerPlay } from '@tabler/icons-react';
import { useI18n, useTranslation } from '../contexts/I18nContext';
import { useAiConfig } from '../hooks/useAiConfig';
import { requestStructuredStream, StreamRequestError } from '../lib/streamRequest';
import { DRILL_CATALOGUE, getDrillDefinition, stepIdsOf } from '../lib/drills/definitions';
import {
  DRILL_PROGRESS_UPDATED_EVENT,
  DRILL_STORAGE_KEY,
  loadDrillProgress,
  markSkipped,
} from '../lib/drills/store';
import { recommendDrill } from '../lib/drills/selector';
import { loadPracticeAttemptEvents } from '../lib/practiceStats';

export type DrillProblemLite = {
  id: string;
  title: { en: string; zh: string };
  difficulty: string;
  tags?: string[];
};

export function DrillRecommendationCard({ problems }: { problems: DrillProblemLite[] }) {
  const { t } = useTranslation();
  const { locale } = useI18n();
  const { config: aiConfig } = useAiConfig();
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<{ id: string; title: string } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const onStorage = (event: StorageEvent) => {
      if (event.key === DRILL_STORAGE_KEY) bump();
    };
    window.addEventListener(DRILL_PROGRESS_UPDATED_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DRILL_PROGRESS_UPDATED_EVENT, bump);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const problemById = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);
  const tagsOf = useMemo(() => {
    const map = new Map(problems.map((p) => [p.id, p.tags ?? []]));
    return (id: string) => map.get(id) ?? [];
  }, [problems]);

  // version 变化时整块重读：本地练习页写完进度后，卡片通过事件自动刷新
  const progressById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof loadDrillProgress>>();
    for (const drill of DRILL_CATALOGUE) {
      map.set(drill.id, loadDrillProgress(drill.id, stepIdsOf(drill.id)));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  const events = useMemo(
    () => loadPracticeAttemptEvents(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version]
  );
  const rec = useMemo(
    () => recommendDrill(events, tagsOf, (id) => progressById.get(id) ?? null, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, events, tagsOf, progressById]
  );

  const problemTitle = (id: string): string => {
    const meta = problemById.get(id);
    return meta ? meta.title[locale as 'en' | 'zh'] || meta.title.zh : id;
  };

  const recDef = rec.drillId ? getDrillDefinition(rec.drillId) : null;
  const startProblemId =
    recDef && rec.startStepId
      ? recDef.steps.find((s) => s.id === rec.startStepId)?.problemId ?? null
      : null;

  const reasonParams: Record<string, string | number> = {};
  if (rec.reasonKey === 'probes-match') {
    rec.evidence.matchingProbeIds.forEach((id, index) => {
      reasonParams[`p${['A', 'B'][index] ?? 'A'}`] = problemTitle(id);
    });
  } else if (rec.reasonKey === 'one-probe-pattern') {
    reasonParams.pA = rec.evidence.oneProbeId ? problemTitle(rec.evidence.oneProbeId) : '?';
  } else if (rec.reasonKey === 'legacy-topic') {
    reasonParams.passed = rec.evidence.legacyPassed;
    reasonParams.count = rec.evidence.legacyCount;
  } else if (rec.reasonKey === 'skipped' && rec.evidence.nextAllowedAt) {
    reasonParams.time = new Date(rec.evidence.nextAllowedAt).toLocaleString();
  } else if (rec.reasonKey === 'stretch-ready' || rec.reasonKey === 'no-drill-needed') {
    reasonParams.passes = rec.evidence.stretchPasses;
    reasonParams.distinct = rec.evidence.stretchDistinct;
  }

  const reasonText = t(`drills.reason.${rec.reasonKey}`, reasonParams);

  const ongoing = DRILL_CATALOGUE.map((drill) => {
    const progress = progressById.get(drill.id);
    const active =
      progress &&
      !progress.completedAt &&
      Object.values(progress.steps).some((step) => step.attempts.length > 0);
    return active ? { drill, progress } : null;
  }).filter((x): x is { drill: (typeof DRILL_CATALOGUE)[number]; progress: ReturnType<typeof loadDrillProgress> } => x !== null);

  const completedDrills = DRILL_CATALOGUE.map((drill) => {
    const progress = progressById.get(drill.id);
    return progress?.completedAt ? { drill, progress } : null;
  }).filter((x): x is { drill: (typeof DRILL_CATALOGUE)[number]; progress: ReturnType<typeof loadDrillProgress> } => x !== null);

  const transferModeOf = (drillId: string): 'assisted' | 'unassisted' | null => {
    const progress = progressById.get(drillId);
    return progress?.steps?.transfer?.completedMode ?? null;
  };

  const handleAiVariation = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    setAiError(null);
    setAiResult(null);
    const objectiveTitle = (recDef?.title ?? DRILL_CATALOGUE[0].title);
    try {
      // 只发送目标摘要，永远不发送历史记录或代码
      const data = await requestStructuredStream<{ problem: any; message: string }>(
        '/api/drill-variation',
        {
          objective: {
            en: `${objectiveTitle.en}. Family: shortest paths on undirected graphs with nonnegative weights.`,
            zh: `${objectiveTitle.zh}。题型：无向图、非负权边的最短路。`,
          },
          config: aiConfig,
        }
      );
      setAiResult({
        id: data.problem.id,
        title: data.problem.title?.en || data.problem.id,
      });
    } catch (err) {
      setAiError((err as StreamRequestError)?.message || String(err));
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <Paper withBorder p="md" radius="md" mb="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group justify="space-between" align="center" mb="xs">
        <Group gap={6}>
          <ThemeIcon size="sm" variant="light" color="teal">
            <IconFlame size={14} />
          </ThemeIcon>
          <Title order={5}>{t('drills.cardTitle')}</Title>
        </Group>
        {rec.kind === 'remediation' && (
          <Badge variant="filled" color="teal" size="sm">
            {t('drills.stepName.diagnose')}
          </Badge>
        )}
        {rec.kind === 'stretch' && (
          <Badge variant="filled" color="orange" size="sm">
            {t('drills.stretchBadge')}
          </Badge>
        )}
      </Group>

      {ongoing.map(({ drill, progress }) => (
        <Alert key={drill.id} color="blue" variant="light" mb="xs">
          <Stack gap={6}>
            <Text size="xs" fw={600}>
              {t('drills.resumeTitle')}: {drill.title[locale === 'zh' ? 'zh' : 'en']}
            </Text>
            <Group gap={6}>
              {drill.steps.map((step) => {
                const state = progress.steps[step.id];
                const passed = Boolean(state?.stepPassedAt);
                return (
                  <Badge
                    key={step.id}
                    component={Link}
                    href={`/problems/${step.problemId}`}
                    variant={passed ? 'filled' : 'light'}
                    color={passed ? 'green' : 'blue'}
                    style={{ cursor: 'pointer', textDecoration: 'none' }}
                  >
                    {t('drills.stepShort', { n: step.order, name: t(`drills.stepName.${step.id}`) })}
                  </Badge>
                );
              })}
            </Group>
            <Group justify="flex-end">
              <Button
                component={Link}
                href={`/problems/${drill.steps.find((s) => s.id === progress.currentStepId)?.problemId}`}
                size="xs"
                variant="light"
                leftSection={<IconPlayerPlay size={12} />}
              >
                {t('drills.continueButton')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      ))}

      {completedDrills.map(({ drill, progress }) => (
        <Stack key={drill.id} gap={4} mb="xs">
          <Text size="sm" fw={600}>
            {t('drills.completedTitle')}: {drill.title[locale === 'zh' ? 'zh' : 'en']}
          </Text>
          <Text size="sm" c="dimmed">
            {transferModeOf(drill.id) === 'assisted'
              ? t('drills.completedAssisted')
              : t('drills.completedUnassisted')}
          </Text>
        </Stack>
      ))}

      {rec.kind !== 'none' && rec.kind !== 'skipped' && (
        <Stack gap="sm">
          <BoxRow label={t('drills.whyTitle')} text={reasonText} />
          <Group>
            {startProblemId && (
              <Button component={Link} href={`/problems/${startProblemId}`} size="sm" color="blue">
                {rec.kind === 'baseline' ? t('drills.startButton') : t('drills.buildButton')}
              </Button>
            )}
            {rec.drillId && (
              <Button
                variant="subtle"
                size="xs"
                color="gray"
                onClick={() => markSkipped(rec.drillId!, stepIdsOf(rec.drillId!))}
              >
                {t('drills.skipButton')}
              </Button>
            )}
          </Group>
          <Group gap={6} align="center">
            {aiConfig && (
              <Button
                size="xs"
                variant="outline"
                color="violet"
                onClick={handleAiVariation}
                disabled={aiBusy}
              >
                {aiBusy ? t('drills.aiVariationGenerating') : t('drills.aiVariationButton')}
              </Button>
            )}
            {aiResult && (
              <Text size="xs" c="dimmed">
                {t('drills.aiVariationSuccess', { title: aiResult.title })}{' '}
                <Link href={`/problems/${aiResult.id}`}>
                  {t('drills.aiVariationOpen')}
                </Link>
              </Text>
            )}
          </Group>
          {aiError && (
            <Alert color="red" variant="light" p="xs">
              <Text size="xs">{aiError}</Text>
            </Alert>
          )}
        </Stack>
      )}

      {rec.kind === 'skipped' && (
        <Text size="sm" c="dimmed">
          {reasonText}
        </Text>
      )}

      {rec.kind === 'none' && rec.reasonKey === 'no-drill-needed' && (
        <Text size="sm" c="dimmed">
          {reasonText}
        </Text>
      )}

      {rec.kind === 'none' && rec.reasonKey === 'stretch-completed' && (
        <Text size="sm" c="dimmed">
          {reasonText}
        </Text>
      )}
    </Paper>
  );
}

function BoxRow({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <Text size="xs" c="dimmed" mb={2}>
        {label}
      </Text>
      <Text size="sm">{text}</Text>
    </div>
  );
}
