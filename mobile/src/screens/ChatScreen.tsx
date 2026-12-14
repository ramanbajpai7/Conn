import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { chat, ChatItemView, type Item, type PermVerdict, type TranscriptRow } from '../chat';
import { Bot, botHex } from '../components/bot';
import { AgentBadge, Icon, type IconName } from '../components/icons';
import { useKeyboardOpen } from '../components/keyboard';
import { PanelHead } from '../components/panel-head';
import { Btn, Dot, Sheet } from '../components/ui';
import { NeedCard } from '../components/need-card';
import { answerNeed, preferStart, stopChat, useChatModel, useNow, type Block, type ChangedFiles, type ChatModel, type Step } from '../model';
import { Breathe, Check, Pop, Press, Rise, Skeleton, Spinner, Typing, useOpen, wait } from '../motion';
import { photoFromDataUrl } from '../photos';
import { haptic } from '../prefs';
import { QuestionCard } from '../question-card';
import { mix, mono, providerHue, providerName, themed, zinc } from '../theme/zinc';

type PermItem = Extract<Item, { kind: 'perm' }>;

// ---- Transcript pieces -------------------------------------------------

// What this phone sent: dim with "Sending…" until the computer has it, then
// "Delivered" for a moment.
function UserBubble({ row }: { row: TranscriptRow }) {
  const item = row.item as Extract<Item, { kind: 'user' }>;
  const pending = item.pending === true;
  const [tick, setTick] = useState<'sending' | 'delivered' | null>(pending ? 'sending' : null);
  const fade = useOpen(!pending, 300);
  useEffect(() => {
    if (pending) {
      setTick('sending');
      return undefined;
    }
    if (tick !== 'sending') return undefined;
    setTick('delivered');
    const t = setTimeout(() => setTick(null), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  return (
    <Animated.View style={[styles.me, { opacity: fade.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }]}>
      <ChatItemView row={row} />
      {tick ? <Text style={styles.tick}>{tick === 'sending' ? 'Sending…' : 'Delivered'}</Text> : null}
    </Animated.View>
  );
}

function Assistant({ row, tint }: { row: TranscriptRow; tint: string }) {
  const item = row.item as Extract<Item, { kind: 'assistant' }>;
  return (
    <View>
      <ChatItemView row={row} />
      {item.streaming ? (
        <Breathe ms={900}>
          <View style={[styles.cursor, { backgroundColor: tint }]} />
        </Breathe>
      ) : null}
    </View>
  );
}

function summary(steps: readonly Step[]): string {
  const reads = steps.filter((s) => s.name === 'Read').length;
  const edits = steps.filter((s) => ['Edit', 'Write', 'MultiEdit'].includes(s.name)).length;
  const runs = steps.filter((s) => s.name === 'Bash').length;
  const parts: string[] = [];
  if (reads) parts.push(`read ${reads} file${reads === 1 ? '' : 's'}`);
  if (edits) parts.push(`edited ${edits}`);
  if (runs) parts.push(`ran ${runs} command${runs === 1 ? '' : 's'}`);
  const failed = steps.filter((s) => s.state === 'failed').length;
  if (parts.length === 0) parts.push(steps[steps.length - 1]?.detail ?? '');
  if (failed) parts.push(`${failed} failed`);
  return parts.filter(Boolean).join(', ');
}

// One row for a run of tool calls. Counting up with a spinner while the turn
// runs; a tick and a summary once it is done. Opens the steps sheet.
function StepsRow({ steps, live, onOpen }: { steps: readonly Step[]; live: boolean; onOpen: () => void }) {
  const running = live && steps.some((s) => s.state === 'running');
  const last = steps[steps.length - 1];
  const n = steps.length;
  return (
    <Press onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${n} steps`} style={styles.steps}>
      {running ? <Spinner size={13} /> : steps.some((s) => s.state === 'failed') ? <Icon name="close" size={14} color={zinc.failed} /> : <Check size={14} draw={false} />}
      <Pop token={n}>
        <Text style={styles.stepsCount}>{`${n} step${n === 1 ? '' : 's'}`}</Text>
      </Pop>
      <Text style={styles.stepsWhat} numberOfLines={1}>
        {running ? `· ${last.name} ${last.detail}` : `· ${summary(steps)}`}
      </Text>
      {running ? null : <Text style={styles.chev}>›</Text>}
    </Press>
  );
}

function ChangesRow({ changes, onOpen }: { changes: ChangedFiles; onOpen: () => void }) {
  const n = changes.files.length;
  return (
    <Press onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${n} files changed`} style={styles.changes} scale={0.98}>
      <Icon name="changes" size={18} color={zinc.fg2} />
      <View style={styles.grow}>
        <Text style={styles.changesTitle}>{`${n} file${n === 1 ? '' : 's'} changed`}</Text>
        <Text style={styles.changesFiles} numberOfLines={1}>
          {changes.files.join(', ')}
        </Text>
      </View>
      <Text style={styles.plus}>+{changes.added}</Text>
      <Text style={styles.minus}>−{changes.removed}</Text>
      <Text style={styles.chev}>›</Text>
    </Press>
  );
}

const VERDICT_SAY: Record<PermVerdict, string> = { allow: 'Allowed', always: 'Always allowed', deny: 'Denied' };

// A permission card: Allow / Always / Deny. The tapped one spins, the rest
// lock, then the card says what was decided.
function PermCard({ item, session, who, tint }: { item: PermItem; session: ChatModel['view']['id']; who: string; tint: string }) {
  const [busy, setBusy] = useState<PermVerdict | null>(null);
  const command = typeof item.input.command === 'string' ? item.input.command : '';
  const file = typeof item.input.file_path === 'string' ? item.input.file_path : typeof item.input.path === 'string' ? item.input.path : '';
  async function act(verdict: PermVerdict): Promise<void> {
    if (busy || item.decided) return;
    haptic.tap();
    setBusy(verdict);
    chat.answer(session, item.id, verdict);
    await wait(700);
    setBusy(null);
    haptic.settle();
  }
  if (item.ask.kind === 'questions') {
    return (
      <QuestionCard
        questions={item.ask.questions}
        tint={tint}
        who={who}
        {...(item.answers ? { answered: item.answers } : {})}
        onAnswer={(reply) => chat.answerQuestions(session, item.id, reply)}
        onSkip={() => chat.answer(session, item.id, 'deny')}
      />
    );
  }
  const settled = item.decided !== undefined && busy === null;
  return (
    <View style={[styles.pcard, { borderColor: settled ? zinc.line : mix(zinc.needs, zinc.line, 0.4) }]}>
      <View style={styles.whoRow}>
        <Text style={styles.kind}>{item.askedBy ?? who} wants to {command ? 'run a command' : file ? 'change a file' : 'use a tool'}</Text>
      </View>
      <Text style={styles.q}>{item.title}</Text>
      {item.reason ? <Text style={styles.reason}>{item.reason}</Text> : null}
      {command ? (
        <View style={styles.cmd}>
          <Text style={styles.cmdText} numberOfLines={2}>
            $ {command}
          </Text>
        </View>
      ) : file ? (
        <View style={styles.cmd}>
          <Text style={styles.cmdText} numberOfLines={2}>
            {file}
          </Text>
        </View>
      ) : null}
      {settled ? (
        <Rise>
          <View style={styles.settled}>
            <Check size={16} />
            <Text style={styles.settledText}>{item.elsewhere ? 'Answered on the computer' : VERDICT_SAY[item.decided!]}</Text>
          </View>
        </Rise>
      ) : (
        <View style={styles.acts}>
          <Btn label="Allow" kind="primary" tint={zinc.working} wide busy={busy === 'allow'} locked={busy !== null && busy !== 'allow'} onPress={() => void act('allow')} />
          <Btn label="Always" wide busy={busy === 'always'} locked={busy !== null && busy !== 'always'} onPress={() => void act('always')} />
          <Btn label="Deny" wide busy={busy === 'deny'} locked={busy !== null && busy !== 'deny'} onPress={() => void act('deny')} />
        </View>
      )}
    </View>
  );
}

function StepsSheet({ steps, title, onClose }: { steps: readonly Step[] | null; title: string; onClose: () => void }) {
  return (
    <Sheet open={steps !== null} onClose={onClose} title={title}>
      {(steps ?? []).map((step) => (
        <View key={step.id} style={styles.steprow}>
          <View style={styles.stepIcon}>
            {step.state === 'running' ? <Spinner size={14} /> : step.state === 'failed' ? <Icon name="close" size={16} color={zinc.failed} /> : <Check size={16} draw={false} />}
          </View>
          <View style={styles.grow}>
            <Text style={styles.stepName}>{step.name}</Text>
            <Text style={styles.stepDetail} selectable>
              {step.detail}
            </Text>
            {step.diff ? (
              <View style={styles.diff}>
                {step.diff.removed.map((line, i) => (
                  <Text key={`r${i}`} style={[styles.diffLine, { color: zinc.failed }]} numberOfLines={1}>
                    - {line}
                  </Text>
                ))}
                {step.diff.added.map((line, i) => (
                  <Text key={`a${i}`} style={[styles.diffLine, { color: zinc.working }]} numberOfLines={1}>
                    + {line}
                  </Text>
                ))}
              </View>
            ) : null}
            {step.output && (step.state === 'failed' || !step.diff) ? (
              <Text style={[styles.stepDetail, step.state === 'failed' && { color: zinc.failed }]} numberOfLines={8} selectable>
                {step.output.trim()}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </Sheet>
  );
}

// ---- Composer ------------------------------------------------------------

function MenuItem({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.menuItem} pressedStyle={styles.menuDown} scale={0.98}>
      <Icon name={icon} size={19} color={zinc.fg2} />
      <Text style={styles.menuText}>{label}</Text>
    </Press>
  );
}

function Thumb({ uri, onRemove }: { uri: string; onRemove: () => void }) {
  return (
    <Pop token={uri} onMount style={styles.thumb}>
      <Image source={{ uri }} accessibilityLabel="Attached photo" style={styles.thumbImage} />
      <Pressable onPress={onRemove} accessibilityLabel="Remove photo" hitSlop={6} style={styles.thumbX}>
        <Icon name="close" size={11} color={zinc.ground} width={2.6} />
      </Pressable>
    </Pop>
  );
}

function CChip({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label: string }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.cchip} scale={0.95}>
      {children}
    </Press>
  );
}

// ---- The screen ----------------------------------------------------------

export function ChatScreen() {
  const model = useChatModel();
  // Drawn as it was while it slides away after Back.
  const last = useRef<ChatModel | null>(null);
  if (model) last.current = model;
  const shown = model ?? last.current;
  if (!shown) return null;
  return <ChatBody key={shown.view.id} model={shown} />;
}

function ChatBody({ model }: { model: ChatModel }) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const { view, teammate, blocks } = model;
  const list = useRef<{ scrollToEnd: (options?: { animated?: boolean }) => void } | null>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const [sheet, setSheet] = useState<{ title: string; steps: readonly Step[] } | null>(null);
  const [menu, setMenu] = useState(false);
  // What a chat that has not started will start on. null: the default.
  const [modePick, setModePick] = useState<string | null>(null);
  const [modelPick, setModelPick] = useState<string | null>(null);
  const now = useNow();
  const [composerH, setComposerH] = useState(80);
  const menuT = useOpen(menu, 220);
  const tint = teammate ? botHex(teammate.color) : providerHue(model.provider);
  const name = teammate?.name ?? (view.title === 'New chat' ? 'New chat' : view.title);
  const agent = providerName(model.provider);
  const who = teammate?.name ?? agent;
  const pose = model.status.tone === 'working' ? 'working' : model.status.tone === 'needs' ? 'waiting' : 'idle';
  const mode = model.modes.length > 0 ? modePick ?? (model.mode || 'Default') : '';
  const modelName = modelPick ?? (model.modelName || model.models.find((entry) => /^default/i.test(entry)) || agent);
  const after = (list: readonly string[], at: string | null): string | null => {
    const next = (at === null ? -1 : list.indexOf(at)) + 1;
    return next >= list.length ? null : list[next];
  };
  function pick(nextMode: string | null, nextModel: string | null): void {
    haptic.pick();
    setModePick(nextMode);
    setModelPick(nextModel);
    preferStart(view.id, {
      provider: model.provider,
      ...(nextMode ? { mode: nextMode } : {}),
      ...(nextModel ? { model: nextModel } : {}),
    });
  }
  const card = model.cards[0];
  const folder = view.folder === 'Drafts' ? 'your current folder' : view.folder;

  useEffect(() => {
    if (!keyboard) return undefined;
    stick.current = true;
    const t = setTimeout(() => list.current?.scrollToEnd({ animated: true }), Platform.OS === 'ios' ? 0 : 60);
    return () => clearTimeout(t);
  }, [keyboard]);

  async function paste(): Promise<void> {
    setMenu(false);
    try {
      if (await Clipboard.hasImageAsync()) {
        const image = await Clipboard.getImageAsync({ format: 'jpeg', jpegQuality: 0.8 });
        const photo = image ? photoFromDataUrl(image.data, image.size.width, image.size.height) : null;
        if (photo) {
          chat.addPhoto(photo);
          return;
        }
      }
      const text = await Clipboard.getStringAsync();
      if (text) chat.setDraft(view.draft ? `${view.draft} ${text}` : text);
    } catch {
      return;
    }
  }

  function send(): void {
    if (view.running) {
      if (model.canStop) {
        haptic.tap();
        stopChat(view.id);
      }
      return;
    }
    if (!view.canSend) return;
    haptic.tap();
    stick.current = true;
    // A teammate's open question takes typed words as its answer, so the
    // card settles on the computer too.
    const words = view.draft.trim();
    if (card?.other && view.photos.length === 0 && words !== '') {
      chat.setDraft('');
      void answerNeed(card, { kind: 'other', text: words }).then((ok) => {
        if (!ok) chat.setDraft(words);
      });
      return;
    }
    chat.send();
  }

  const empty = view.rows.length === 0;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <PanelHead
        onBack={chat.back}
        art={teammate ? <Bot mark={teammate.mark} color={teammate.color} size={36} pose={pose} /> : <AgentBadge provider={model.provider} size={36} />}
        title={name}
        sub={(
          <>
            <Dot tone={model.status.tone} pulse={model.status.tone === 'working'} />
            <Text style={styles.st} numberOfLines={1}>
              {model.status.text}
            </Text>
          </>
        )}
      />
      <ScrollView
        ref={(node) => {
          list.current = node;
        }}
        style={styles.flex}
        contentContainerStyle={[styles.msgs, empty && styles.msgsEmpty]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        onScroll={(event) => {
          const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
          const gap = contentSize.height - layoutMeasurement.height - contentOffset.y;
          stick.current = gap < 80;
          setAway(gap > 240);
        }}
        scrollEventThrottle={64}
        onContentSizeChange={() => {
          if (stick.current) list.current?.scrollToEnd({ animated: !empty });
        }}
      >
        {model.loading ? (
          <View style={styles.bones}>
            <Skeleton height={44} width="70%" radius={20} style={styles.boneMe} />
            <Skeleton height={34} width={180} radius={99} />
            <Skeleton height={90} radius={14} />
          </View>
        ) : empty && model.cards.length === 0 ? (
          <Rise style={styles.hello}>
            {teammate ? <Bot mark={teammate.mark} color={teammate.color} size={72} /> : <AgentBadge provider={model.provider} size={48} />}
            <Text style={styles.helloText}>
              {teammate ? `Start a conversation with ${teammate.name}.` : (
                <>
                  A new chat in <Text style={styles.helloStrong}>{folder}</Text>.{'\n'}It starts on the computer when you send.
                </>
              )}
            </Text>
          </Rise>
        ) : (
          blocks.map((block) => (
            <Rise key={block.key}>
              <BlockView block={block} model={model} who={who} tint={tint} onSteps={(title, steps) => setSheet({ title, steps })} />
            </Rise>
          ))
        )}
        {model.loading ? null : model.cards.map((need, index) => (
          <View key={need.id} style={styles.card}>
            <NeedCard need={need} {...(teammate ? { teammate } : {})} gone={false} now={now} index={index} onLeft={() => undefined} />
          </View>
        ))}
      </ScrollView>

      {away ? (
        <View style={[styles.downWrap, { bottom: composerH + 12 }]} pointerEvents="box-none">
          <Pop token="down" onMount>
            <Press
              onPress={() => {
                stick.current = true;
                list.current?.scrollToEnd({ animated: true });
              }}
              accessibilityRole="button"
              accessibilityLabel="Back to the newest"
              style={styles.down}
            >
              <Icon name="down" size={18} />
            </Press>
          </Pop>
        </View>
      ) : null}

      <View
        onLayout={(e) => setComposerH(e.nativeEvent.layout.height)}
        style={[styles.composer, { marginBottom: keyboard ? 8 : Math.max(26, insets.bottom + 8) }]}
      >
        {view.photos.length > 0 ? (
          <View style={styles.thumbs}>
            {view.photos.map((photo, index) => (
              <Thumb key={`${photo.uri}:${index}`} uri={photo.uri} onRemove={() => chat.dropPhoto(index)} />
            ))}
          </View>
        ) : null}
        <TextInput
          value={view.draft}
          onChangeText={chat.setDraft}
          placeholder={teammate ? `Message ${teammate.name}` : empty ? `Plan, build, or ask about ${view.folder === 'Drafts' ? 'this folder' : view.folder}` : `Message ${agent}`}
          placeholderTextColor={zinc.fg3}
          accessibilityLabel="Message"
          multiline
          style={styles.field}
        />
        <View style={styles.cbar}>
          <CChip label="Attach" onPress={() => view.canAttach && setMenu(true)}>
            <Icon name="plus" size={14} color={view.canAttach ? zinc.fg2 : zinc.fg3} width={2.2} />
          </CChip>
          {mode ? (
            <CChip label={`Mode ${mode}`} onPress={() => pick(after(model.modes, modePick), modelPick)}>
              <Icon name="hand" size={14} color={zinc.fg2} />
              <Text style={styles.cchipText}>{mode}</Text>
            </CChip>
          ) : null}
          <CChip label={`Model ${modelName}`} onPress={model.models.length > 1 ? () => pick(modePick, after(model.models, modelPick)) : undefined}>
            <Text style={styles.cchipText}>{modelName}</Text>
          </CChip>
          {/* Pushes Send to the right edge. Press wraps its child, so a
              margin on the button itself never reaches the row. */}
          <View style={styles.cgap} />
          <Press
            onPress={send}
            disabled={view.running ? !model.canStop : !view.canSend}
            accessibilityRole="button"
            accessibilityLabel={view.running ? 'Stop' : 'Send'}
            accessibilityHint={view.running && !model.canStop ? 'Stop the turn on the computer' : undefined}
            scale={0.9}
            style={[
              styles.send,
              view.running && styles.stop,
              (view.running ? !model.canStop : !view.canSend) && styles.sendOff,
            ]}
          >
            <Pop token={view.running ? 'stop' : 'send'}>
              <Icon name={view.running ? 'stop' : 'up'} size={18} color={view.running ? '#FFFFFF' : zinc.ground} width={2.4} />
            </Pop>
          </Press>
        </View>
      </View>

      {menu ? <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(false)} accessibilityLabel="Close menu" /> : null}
      <Animated.View
        pointerEvents={menu ? 'auto' : 'none'}
        style={[
          styles.menu,
          { bottom: composerH + 30 },
          {
            opacity: menuT,
            transform: [
              { translateX: -95 },
              { translateY: 70 },
              { scale: menuT.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
              { translateX: 95 },
              { translateY: -70 },
            ],
          },
        ]}
      >
        <MenuItem icon="camera" label="Take photo" onPress={() => { setMenu(false); chat.attach('camera'); }} />
        <MenuItem icon="photos" label="Choose photos" onPress={() => { setMenu(false); chat.attach('library'); }} />
        <MenuItem icon="clipboard" label="Paste from clipboard" onPress={() => void paste()} />
      </Animated.View>

      <StepsSheet steps={sheet?.steps ?? null} title={sheet?.title ?? ''} onClose={() => setSheet(null)} />
    </KeyboardAvoidingView>
  );
}

function BlockView({ block, model, who, tint, onSteps }: {
  block: Block;
  model: ChatModel;
  who: string;
  tint: string;
  onSteps: (title: string, steps: readonly Step[]) => void;
}) {
  switch (block.kind) {
    case 'row': {
      const kind = block.row.item.kind;
      if (kind === 'user') return <UserBubble row={block.row} />;
      if (kind === 'assistant') return <Assistant row={block.row} tint={tint} />;
      return <ChatItemView row={block.row} />;
    }
    case 'steps':
      return (
        <StepsRow
          steps={block.steps}
          live={block.live}
          onOpen={() => onSteps(`${block.steps.length} step${block.steps.length === 1 ? '' : 's'}`, block.steps)}
        />
      );
    case 'perm':
      return <PermCard item={block.item} session={model.view.id} who={who} tint={tint} />;
    case 'changes':
      return <ChangesRow changes={block.changes} onOpen={() => onSteps(`${block.changes.files.length} files changed`, block.changes.steps)} />;
    case 'typing':
      return <Typing />;
    default: {
      const never: never = block;
      return never;
    }
  }
}

const styles = themed(() => StyleSheet.create({
  screen: { flex: 1, backgroundColor: zinc.ground },
  flex: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  st: { fontSize: 12.5, color: zinc.fg2, flexShrink: 1 },
  msgs: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 20, gap: 14 },
  msgsEmpty: { flexGrow: 1, justifyContent: 'center' },
  bones: { gap: 14 },
  boneMe: { alignSelf: 'flex-end' },
  hello: { alignItems: 'center', gap: 14, paddingHorizontal: 24, marginBottom: 40 },
  helloText: { color: zinc.fg2, textAlign: 'center', fontSize: 15, lineHeight: 21 },
  helloStrong: { color: zinc.fg, fontWeight: '700' },
  me: {
    alignSelf: 'flex-end',
    maxWidth: '84%',
    backgroundColor: zinc.raisedFill,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  tick: { alignSelf: 'flex-end', fontSize: 11, color: zinc.fg3, marginTop: 2 },
  cursor: { width: 7, height: 15, borderRadius: 2, marginTop: -4 },
  steps: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 34,
    maxWidth: '100%',
    paddingHorizontal: 12,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: zinc.line,
  },
  stepsCount: { color: zinc.fg, fontWeight: '600', fontSize: 13 },
  stepsWhat: { color: zinc.fg2, fontSize: 13, flexShrink: 1 },
  chev: { color: zinc.fg3, fontSize: 15 },
  changes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: zinc.line,
    backgroundColor: zinc.sheet,
  },
  changesTitle: { color: zinc.fg, fontWeight: '700', fontSize: 14.5 },
  changesFiles: { color: zinc.fg2, fontSize: 12.5 },
  plus: { color: zinc.working, fontWeight: '600' },
  minus: { color: zinc.failed, fontWeight: '600' },
  pcard: { backgroundColor: zinc.sheet, borderWidth: 1, borderRadius: 18, padding: 14 },
  whoRow: { flexDirection: 'row', alignItems: 'center' },
  kind: { color: zinc.fg3, fontSize: 13.5 },
  q: { color: zinc.fg, fontWeight: '600', fontSize: 15.5, marginTop: 2, marginBottom: 10 },
  reason: { color: zinc.fg2, fontSize: 13.5, marginTop: -6, marginBottom: 10 },
  cmd: { backgroundColor: zinc.code, borderWidth: 1, borderColor: zinc.line, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 11, marginBottom: 12 },
  cmdText: { fontFamily: mono, fontSize: 12.5, color: zinc.fg2 },
  acts: { flexDirection: 'row', gap: 8 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  settledText: { color: zinc.fg2, fontSize: 13.5 },
  steprow: { flexDirection: 'row', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: zinc.line },
  stepIcon: { width: 16, marginTop: 2, alignItems: 'center' },
  stepName: { color: zinc.fg, fontWeight: '600', fontSize: 13.5 },
  stepDetail: { color: zinc.fg2, fontSize: 12.5, fontFamily: mono },
  diff: { backgroundColor: zinc.code, borderWidth: 1, borderColor: zinc.line, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginTop: 6 },
  diffLine: { fontFamily: mono, fontSize: 12, lineHeight: 18 },
  downWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  down: {
    width: 38,
    height: 38,
    borderRadius: 99,
    backgroundColor: zinc.bar,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: zinc.shadow,
  },
  composer: {
    marginHorizontal: 12,
    backgroundColor: zinc.sheet,
    borderWidth: 1,
    borderColor: zinc.line2,
    borderRadius: 26,
    paddingTop: 10,
    paddingBottom: 8,
    paddingLeft: 16,
    paddingRight: 10,
  },
  thumbs: { flexDirection: 'row', gap: 8, paddingBottom: 8, paddingTop: 4 },
  thumb: { width: 58, height: 58 },
  thumbImage: { width: 58, height: 58, borderRadius: 12, backgroundColor: zinc.raisedFill },
  thumbX: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 99,
    backgroundColor: zinc.fg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: { color: zinc.fg, fontSize: 15.5, paddingTop: 4, paddingBottom: 10, maxHeight: 140, outlineStyle: 'none' } as object,
  cbar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cchip: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 99,
    backgroundColor: zinc.raisedFill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  cchipText: { color: zinc.fg2, fontSize: 12.5, fontWeight: '500' },
  cgap: { flex: 1 },
  card: { marginTop: 12 },
  send: { width: 38, height: 38, borderRadius: 99, backgroundColor: zinc.fg, alignItems: 'center', justifyContent: 'center' },
  stop: { backgroundColor: zinc.failed },
  sendOff: { opacity: 0.35 },
  menu: {
    position: 'absolute',
    left: 14,
    width: 230,
    backgroundColor: zinc.raisedFill,
    borderRadius: 18,
    padding: 6,
    boxShadow: zinc.shadow,
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 46, paddingHorizontal: 12, borderRadius: 12 },
  menuDown: { backgroundColor: zinc.hover },
  menuText: { color: zinc.fg, fontWeight: '500', fontSize: 15 },
}));
