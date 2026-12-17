/**
 * 轨迹测验面板：在回放器里先预测、再揭晓。
 *
 * 只负责出题与判分展示；「未作答时遮住变量表里的那个值」在 TracePlayer
 * 里做，因为只有它知道当前拖到哪一步。
 */
import { useState } from 'react';
import { Alert, Button, Group, Paper, Text, TextInput, Title } from '@mantine/core';
import { IconBulb, IconPlayerTrackNext } from '@tabler/icons-react';
import { useTranslation } from '../contexts/I18nContext';
import { checkTraceQuizAnswer, type TraceQuiz } from '../lib/trace/quiz';

export interface TraceQuizResult {
  given: string;
  correct: boolean;
  revealed: boolean;
}

interface TraceQuizPanelProps {
  quiz: TraceQuiz;
  result: TraceQuizResult | null;
  onSubmit: (result: TraceQuizResult) => void;
  onJump: () => void;
}

export default function TraceQuizPanel({ quiz, result, onSubmit, onJump }: TraceQuizPanelProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');

  const submit = () => {
    if (result) return;
    onSubmit({ given: value, correct: checkTraceQuizAnswer(quiz.expected, value), revealed: false });
  };

  const reveal = () => {
    if (result) return;
    onSubmit({ given: '', correct: false, revealed: true });
  };

  return (
    <Paper withBorder p="sm" radius="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group gap={6} mb={6}>
        <IconBulb size={15} />
        <Title order={6}>{t('traceQuiz.title')}</Title>
      </Group>

      <Text size="sm" mb={8}>
        {t('traceQuiz.question', { step: quiz.stepIndex + 1, line: quiz.line, fn: quiz.fn, name: quiz.variable })}
      </Text>

      {result === null ? (
        <Group gap="xs" wrap="nowrap">
          <TextInput
            size="xs"
            style={{ flex: 1 }}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit();
            }}
            placeholder={t('traceQuiz.placeholder')}
            classNames={{ input: 'mono-input' }}
            aria-label={t('traceQuiz.placeholder')}
          />
          <Button size="compact-xs" onClick={submit} disabled={!value.trim()}>
            {t('traceQuiz.check')}
          </Button>
          <Button size="compact-xs" variant="subtle" color="gray" onClick={reveal}>
            {t('traceQuiz.reveal')}
          </Button>
        </Group>
      ) : (
        <Group gap="xs" align="center" wrap="nowrap">
          <Text size="xs" ff="monospace">
            {quiz.variable} = {quiz.expected}
          </Text>
        </Group>
      )}

      {result !== null && (
        <Alert
          mt="xs"
          p="xs"
          variant="light"
          color={result.correct ? 'teal' : 'red'}
          title={result.correct ? t('traceQuiz.correct') : t('traceQuiz.wrongTitle')}
        >
          <Text size="xs">
            {result.revealed
              ? t('traceQuiz.revealed', { expected: quiz.expected })
              : result.correct
                ? t('traceQuiz.correctHint')
                : t('traceQuiz.wrong', { given: result.given, expected: quiz.expected })}
          </Text>
          <Button
            mt={6}
            size="compact-xs"
            variant="light"
            leftSection={<IconPlayerTrackNext size={12} />}
            onClick={onJump}
          >
            {t('traceQuiz.jump', { step: quiz.stepIndex + 1 })}
          </Button>
        </Alert>
      )}
    </Paper>
  );
}
