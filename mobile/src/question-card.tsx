import { useState, type ReactElement } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { OTHER, replyOf, type Question, type Reply } from '../../src/shared/ask-answers.js';
import { Check, Press, Spinner, wait } from './motion';
import { haptic } from './prefs';
import { alpha, mix, themed, zinc } from './theme/zinc';
import { Btn } from './components/ui';

/* A question an agent asked (AskUserQuestion), answered in the chat. One
   question with single picks answers on the tap: the key spins while the
   computer takes it, then the pick stays lit. More questions, or several
   picks, collect the answers and send them together. "Something else"
   opens a field for the person's own words. Once answered the card says
   what was chosen. */

function chosenOf(pick: string | string[] | undefined): readonly string[] {
  if (typeof pick === 'string') return [pick];
  if (Array.isArray(pick)) return pick;
  return [];
}

export function QuestionCard(props: {
  readonly questions: readonly Question[];
  readonly tint: string;
  readonly who: string;
  readonly when?: string;
  readonly answered?: Readonly<Record<string, string>>;
  readonly onAnswer: (reply: Reply) => void;
  readonly onSkip: () => void;
}): ReactElement {
  const { questions, tint, who, when, answered, onAnswer, onSkip } = props;
  const [picked, setPicked] = useState<Record<string, string | string[]>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const quick = questions.length === 1 && !questions[0].multiSelect;
  const reply = replyOf(questions, picked, typed);
  const locked = busy !== null || done || answered !== undefined;

  async function commit(next: Reply, key: string): Promise<void> {
    haptic.tap();
    setBusy(key);
    onAnswer(next);
    await wait(650);
    setBusy(null);
    setDone(true);
    haptic.settle();
  }

  function choose(question: Question, value: string): void {
    if (locked) return;
    if (quick && value !== OTHER) {
      const next = { [question.question]: value };
      setPicked(next);
      void commit(replyOf(questions, next, typed), value);
      return;
    }
    haptic.pick();
    setPicked((cur) => {
      if (!question.multiSelect) return { ...cur, [question.question]: value };
      const had = chosenOf(cur[question.question]);
      const list = had.includes(value) ? had.filter((v) => v !== value) : [...had, value];
      return { ...cur, [question.question]: list };
    });
  }

  // Answered before this card saw it (or long ago): just what was chosen.
  if (answered && busy === null && !done) {
    return (
      <View style={[styles.card, { borderColor: zinc.line }]}>
        <Text style={styles.kind}>{who} asked</Text>
        {Object.entries(answered).map(([question, answer]) => (
          <View key={question} style={styles.answered}>
            <Text style={styles.q}>{question}</Text>
            <View style={styles.settled}>
              <Check size={16} draw={false} />
              <Text style={styles.settledText}>{answer.replace(/\s*\(Recommended\)/g, '')}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={[styles.card, { borderColor: mix(tint, zinc.line, 0.45) }]}>
      <View style={styles.whoRow}>
        <Text style={styles.kind}>{who} asks</Text>
        {when ? <Text style={styles.when}>{when}</Text> : null}
      </View>
      {questions.map((question) => {
        const chosen = chosenOf(picked[question.question]);
        const options = [
          ...question.options.map((option, i) => ({ key: String(i + 1), label: option.label, value: option.label, detail: option.description })),
          { key: '…', label: 'Something else', value: OTHER, detail: undefined },
        ];
        return (
          <View key={question.question} style={styles.question}>
            {question.header ? <Text style={styles.header}>{question.header}</Text> : null}
            <Text style={styles.q}>{question.question}</Text>
            {options.map((option) => {
              const on = chosen.includes(option.value);
              const spinning = busy === option.value;
              return (
                <Press
                  key={option.value}
                  onPress={() => choose(question, option.value)}
                  disabled={locked}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: locked }}
                  accessibilityLabel={option.label}
                  style={[
                    styles.opt,
                    on && { borderColor: tint, backgroundColor: alpha(tint, 0.14) },
                    locked && !on && styles.dim,
                  ]}
                >
                  <View style={styles.key}>
                    {spinning ? <Spinner size={12} /> : <Text style={styles.keyText}>{option.key}</Text>}
                  </View>
                  <View style={styles.optBody}>
                    <Text style={styles.optLabel}>{option.label}</Text>
                    {option.detail ? <Text style={styles.optDetail}>{option.detail}</Text> : null}
                  </View>
                </Press>
              );
            })}
            {chosen.includes(OTHER) && !done ? (
              <TextInput
                value={typed[question.question] ?? ''}
                onChangeText={(text) => setTyped((cur) => ({ ...cur, [question.question]: text }))}
                placeholder="Your answer"
                placeholderTextColor={zinc.fg3}
                accessibilityLabel={`Your answer to ${question.question}`}
                autoFocus
                style={styles.other}
              />
            ) : null}
          </View>
        );
      })}
      {done ? (
        <View style={styles.settled}>
          <Check size={16} />
          <Text style={styles.settledText}>Answered</Text>
        </View>
      ) : quick && !chosen(picked, questions[0]).includes(OTHER) ? (
        <View style={styles.acts}>
          <Btn label="Skip" kind="quiet" small onPress={onSkip} locked={locked} />
        </View>
      ) : (
        <View style={styles.acts}>
          <Btn
            label="Send answers"
            kind="primary"
            tint={tint}
            small
            busy={busy === 'send'}
            locked={!reply.complete || locked}
            onPress={() => void commit(reply, 'send')}
          />
          <Btn label="Skip" kind="quiet" small onPress={onSkip} locked={locked} />
        </View>
      )}
    </View>
  );
}

function chosen(picked: Record<string, string | string[]>, question: Question): readonly string[] {
  return chosenOf(picked[question.question]);
}

const styles = themed(() => StyleSheet.create({
  card: { backgroundColor: zinc.sheet, borderWidth: 1, borderRadius: 18, padding: 14, gap: 4 },
  whoRow: { flexDirection: 'row', alignItems: 'center' },
  kind: { color: zinc.fg3, fontSize: 13.5 },
  when: { marginLeft: 'auto', color: zinc.fg3, fontSize: 12 },
  question: { gap: 0, marginTop: 2 },
  header: { color: zinc.needs, fontSize: 12.5, fontWeight: '600', marginTop: 4 },
  q: { color: zinc.fg, fontWeight: '600', fontSize: 15.5, marginTop: 2, marginBottom: 4 },
  opt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: zinc.line2,
    marginTop: 8,
  },
  dim: { opacity: 0.5 },
  key: { width: 22, height: 22, borderRadius: 7, backgroundColor: zinc.raisedFill, alignItems: 'center', justifyContent: 'center' },
  keyText: { fontSize: 12, color: zinc.fg2 },
  optBody: { flex: 1 },
  optLabel: { color: zinc.fg, fontWeight: '500', fontSize: 15 },
  optDetail: { color: zinc.fg2, fontSize: 12.5, marginTop: 1 },
  other: {
    color: zinc.fg,
    fontSize: 15,
    borderWidth: 1,
    borderColor: zinc.line2,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 8,
  },
  acts: { flexDirection: 'row', gap: 8, marginTop: 12 },
  answered: { marginTop: 6 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, marginTop: 6 },
  settledText: { color: zinc.fg2, fontSize: 13.5 },
}));
