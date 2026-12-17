/**
 * Stats 页上的「今天练什么」卡片：1 道新题 + 1 道到期复习 + 1 道同 tag 变体。
 *
 * 纯客户端、确定性编排（见 lib/review/session）。不替用户做诊断，
 * 只按「尝试次数最少的 tag + 复习队列 + 变体」把一次训练摆好。
 */
import Link from 'next/link';
import { useMemo } from 'react';
import { Badge, Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconRoute } from '@tabler/icons-react';
import { useI18n, useTranslation } from '../contexts/I18nContext';
import { usePracticeStatsVersion } from '../hooks/usePracticeStatsVersion';
import { loadPracticeAttemptEvents } from '../lib/practiceStats';
import { buildSessionPlan } from '../lib/review/session';
import type { ReviewProblemLite } from '../lib/review/queue';

type Row = { kind: 'new' | 'review' | 'variant'; problemId: string; tag: string };

export function SessionPlanCard({ problems }: { problems: ReviewProblemLite[] }) {
  const { t } = useTranslation();
  const { locale } = useI18n();
  const version = usePracticeStatsVersion();

  const rows = useMemo<Row[]>(() => {
    const plan = buildSessionPlan(loadPracticeAttemptEvents(), problems, { nowMs: Date.now() });
    return [
      plan.newProblem ? { kind: 'new' as const, ...plan.newProblem } : null,
      plan.review ? { kind: 'review' as const, ...plan.review } : null,
      plan.variant ? { kind: 'variant' as const, ...plan.variant } : null,
    ].filter((row): row is Row => row !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, problems]);

  const problemById = useMemo(() => new Map(problems.map((problem) => [problem.id, problem])), [problems]);

  const titleOf = (problemId: string): string => {
    const meta = problemById.get(problemId);
    if (!meta) return problemId;
    return meta.title[locale as 'en' | 'zh'] || meta.title.zh || problemId;
  };

  const tagLabel = (tag: string): string => {
    const key = `tags.${tag}`;
    const translated = t(key);
    return translated !== key ? translated : tag;
  };

  if (rows.length === 0) return null;

  return (
    <Paper withBorder p="md" radius="md" mb="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group gap={6} mb="xs">
        <ThemeIcon size="sm" variant="light" color="grape">
          <IconRoute size={14} />
        </ThemeIcon>
        <Title order={5}>{t('session.cardTitle')}</Title>
      </Group>

      <Stack gap={6}>
        {rows.map((row) => (
          <Group key={`${row.kind}-${row.problemId}`} justify="space-between" gap="xs" wrap="nowrap">
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <Badge size="xs" variant="light" color={row.kind === 'new' ? 'blue' : row.kind === 'review' ? 'indigo' : 'grape'}>
                {t(`session.${row.kind}`)}
              </Badge>
              <Text size="sm" truncate>
                {titleOf(row.problemId)}
              </Text>
              <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                {tagLabel(row.tag)}
              </Text>
            </Group>
            <Button
              component={Link}
              href={`/problems/${row.problemId}${row.kind === 'review' ? '?cold=1' : ''}`}
              size="compact-xs"
              variant="subtle"
            >
              {t('session.open')}
            </Button>
          </Group>
        ))}
      </Stack>
    </Paper>
  );
}
