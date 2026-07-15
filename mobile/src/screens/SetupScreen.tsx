import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BrandHeader } from '../components/AppChrome';
import { bridgeLimitsUrl, fetchBridgeUsage } from '../adapters/bridge';
import type { Preferences, ProviderSource } from '../storage/preferences';
import {
  deleteSecret,
  getSecret,
  hasSecret,
  secretsPersistForSessionOnly,
  setSecret,
  type SecretName,
} from '../storage/secrets';
import { colors, fonts } from '../theme';

interface ConnectionCardProps {
  source: ProviderSource;
  name: string;
  short: string;
  description: string;
  secretName: SecretName;
  secretLabel: string;
  secretPlaceholder: string;
  enabled: boolean;
  accent: string;
  baseUrl?: string;
  onBaseUrlChange?: (value: string) => void;
  onBaseUrlApply?: (value: string) => void;
  onToggle: (enabled: boolean) => void;
  onCredentialsChanged: (refreshAfterChange: boolean) => Promise<void>;
}

function ConnectionCard({
  name,
  short,
  description,
  secretName,
  secretLabel,
  secretPlaceholder,
  enabled,
  accent,
  baseUrl,
  onBaseUrlChange,
  onBaseUrlApply,
  onToggle,
  onCredentialsChanged,
}: ConnectionCardProps) {
  const [secret, setSecretValue] = useState('');
  const [configured, setConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testingUrl, setTestingUrl] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);

  const showNotice = (message: string, error = false) => setNotice({ message, error });

  useEffect(() => {
    let alive = true;
    void hasSecret(secretName)
      .then((value) => {
        if (alive) setConfigured(value);
      })
      .catch(() => {
        if (alive) showNotice('Could not read encrypted credential status.', true);
      });
    return () => {
      alive = false;
    };
  }, [secretName]);

  const save = async () => {
    if (!secret.trim()) return;
    setSaving(true);
    setNotice(null);
    try {
      await setSecret(secretName, secret);
      setSecretValue('');
      setConfigured(true);
      try {
        await onCredentialsChanged(true);
        showNotice(secretsPersistForSessionOnly ? 'Available for this browser session.' : 'Saved in encrypted device storage.');
      } catch {
        showNotice('Credential saved, but prior cached or alert state could not be fully cleared.', true);
      }
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not save this credential.', true);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (removing) return;
    setRemoving(true);
    setNotice(null);
    try {
      await deleteSecret(secretName);
      setConfigured(false);
      setSecretValue('');
      try {
        await onCredentialsChanged(false);
        showNotice('Credential and cached readings removed.');
      } catch {
        showNotice('Credential removed, but prior cached or alert state could not be fully cleared.', true);
      }
    } catch (error) {
      let localStateFailure = false;
      try {
        await onCredentialsChanged(false);
      } catch {
        localStateFailure = true;
      }
      showNotice(
        localStateFailure
          ? 'The credential and its prior cached or alert state could not be fully removed.'
          : error instanceof Error ? error.message : 'Could not remove this credential.',
        true,
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <View style={[styles.connectionCard, enabled && { borderColor: `${accent}66` }]}>
      <View style={styles.connectionHeader}>
        <View style={[styles.sourceMark, { backgroundColor: accent }]}>
          <Text style={styles.sourceMarkText}>{short}</Text>
        </View>
        <View style={styles.connectionIdentity}>
          <View style={styles.nameLine}>
            <Text style={styles.connectionName}>{name}</Text>
            {configured ? (
              <View style={styles.savedBadge}>
                <View style={styles.savedDot} />
                <Text style={styles.savedText}>KEY READY</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.connectionDescription}>{description}</Text>
        </View>
        <Switch
          value={enabled}
          onValueChange={onToggle}
          accessibilityLabel={`${enabled ? 'Disable' : 'Enable'} ${name}`}
          trackColor={{ false: colors.line, true: accent }}
          thumbColor={enabled ? colors.ink : colors.muted}
        />
      </View>

      {enabled ? (
        <View style={styles.form}>
          {onBaseUrlChange ? (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>BRIDGE URL</Text>
              <TextInput
                value={baseUrl}
                onChangeText={onBaseUrlChange}
                placeholder="https://desktop.example.net"
                placeholderTextColor={colors.dim}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                keyboardType="url"
                accessibilityLabel="Desktop bridge URL"
                style={styles.input}
              />
              <Pressable
                onPress={() => void (async () => {
                  const value = baseUrl?.trim() ?? '';
                  if (!/^https?:\/\//i.test(value)) {
                    showNotice('Enter a full URL beginning with https:// or http://.', true);
                    return;
                  }
                  try {
                    bridgeLimitsUrl(value);
                  } catch (error) {
                    showNotice(error instanceof Error ? error.message : 'Enter a valid bridge URL.', true);
                    return;
                  }
                  setTestingUrl(true);
                  showNotice('Testing the bridge with the saved token…');
                  onBaseUrlApply?.(value);
                  try {
                    const token = await getSecret('bridge.accessToken');
                    const result = await fetchBridgeUsage({ baseUrl: value, accessToken: token ?? '' });
                    showNotice(
                      result.ok
                        ? `Bridge replied with ${Object.keys(result.providers).length} source${Object.keys(result.providers).length === 1 ? '' : 's'}.`
                        : result.errors[0]?.message ?? 'Bridge test failed.',
                      !result.ok,
                    );
                  } catch (error) {
                    showNotice(error instanceof Error ? error.message : 'Bridge test could not be completed.', true);
                  } finally {
                    setTestingUrl(false);
                  }
                })()}
                disabled={!baseUrl?.trim() || testingUrl}
                accessibilityRole="button"
                style={({ pressed }) => [styles.applyUrlButton, !baseUrl?.trim() && styles.buttonDisabled, pressed && styles.pressed]}
              >
                {testingUrl ? <ActivityIndicator size="small" color={colors.signal} /> : <Ionicons name="radio-outline" size={15} color={colors.signal} />}
                <Text style={styles.applyUrlText}>{testingUrl ? 'Testing…' : 'Apply & test URL'}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>{secretLabel.toUpperCase()}</Text>
            <TextInput
              value={secret}
              onChangeText={setSecretValue}
              placeholder={configured ? 'Enter a replacement to rotate' : secretPlaceholder}
              placeholderTextColor={colors.dim}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              textContentType="none"
              importantForAutofill="noExcludeDescendants"
              accessibilityLabel={secretLabel}
              style={styles.input}
              onSubmitEditing={() => void save()}
            />
          </View>
          {secretsPersistForSessionOnly ? (
            <View style={styles.webNotice}>
              <Ionicons name="shield-checkmark-outline" size={15} color={colors.amber} />
              <Text style={styles.webNoticeText}>Web safety: credentials stay in memory and clear on reload.</Text>
            </View>
          ) : null}
          {notice ? <Text style={[styles.notice, notice.error && styles.noticeError]} accessibilityRole="alert">{notice.message}</Text> : null}
          <View style={styles.formActions}>
            <Pressable
              onPress={() => void save()}
              disabled={!secret.trim() || saving || removing}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.saveButton,
                (!secret.trim() || saving || removing) && styles.buttonDisabled,
                pressed && styles.pressed,
              ]}
            >
              {saving ? <ActivityIndicator size="small" color={colors.ink} /> : <Ionicons name="lock-closed" size={15} color={colors.ink} />}
              <Text style={styles.saveButtonText}>{configured ? 'Replace key' : 'Save securely'}</Text>
            </Pressable>
            {configured ? (
              <Pressable
                onPress={() => void remove()}
                disabled={removing || saving}
                accessibilityRole="button"
                style={({ pressed }) => [styles.removeButton, (removing || saving) && styles.buttonDisabled, pressed && styles.pressed]}
              >
                {removing ? <ActivityIndicator size="small" color={colors.danger} /> : <Text style={styles.removeText}>Remove</Text>}
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

interface Props {
  preferences: Preferences;
  onChange: (preferences: Preferences) => void;
  onCredentialsChanged: (refreshAfterChange: boolean) => Promise<void>;
}

export function SetupScreen({ preferences, onChange, onCredentialsChanged }: Props) {
  const [bridgeUrlDraft, setBridgeUrlDraft] = useState(preferences.bridgeBaseUrl);

  useEffect(() => {
    setBridgeUrlDraft(preferences.bridgeBaseUrl);
  }, [preferences.bridgeBaseUrl]);

  const setEnabled = (source: ProviderSource, enabled: boolean) =>
    onChange({ ...preferences, enabled: { ...preferences.enabled, [source]: enabled } });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <BrandHeader demo={preferences.demoMode} />
      <View style={styles.titleBlock}>
        <Text style={styles.kicker}>02 / SOURCES</Text>
        <Text style={styles.title}>Connect the{`\n`}signals you trust.</Text>
        <Text style={styles.intro}>Use a direct provider key, or pair with an authenticated bridge on your desktop.</Text>
      </View>

      <Pressable
        onPress={() => onChange({ ...preferences, demoMode: !preferences.demoMode })}
        accessibilityRole="switch"
        accessibilityState={{ checked: preferences.demoMode }}
        aria-checked={preferences.demoMode}
        style={({ pressed }) => [styles.demoCard, preferences.demoMode && styles.demoCardActive, pressed && styles.pressed]}
      >
        <View style={styles.demoIcon}>
          <Ionicons name="flask-outline" size={22} color={preferences.demoMode ? colors.ink : colors.signal} />
        </View>
        <View style={styles.demoCopy}>
          <Text style={[styles.demoTitle, preferences.demoMode && { color: colors.ink }]}>Demo signal</Text>
          <Text style={[styles.demoDescription, preferences.demoMode && { color: '#354326' }]}>Explore the full dashboard with realistic local sample data.</Text>
        </View>
        <Text style={[styles.demoState, preferences.demoMode && { color: colors.ink }]}>{preferences.demoMode ? 'ON' : 'OFF'}</Text>
      </Pressable>

      {preferences.demoMode ? (
        <View style={styles.demoHint}>
          <Ionicons name="information-circle-outline" color={colors.muted} size={17} />
          <Text style={styles.demoHintText}>Direct sources are paused while demo mode is on. Your saved keys remain untouched.</Text>
        </View>
      ) : null}

      <View style={styles.sectionLabelRow}>
        <Text style={styles.sectionLabel}>DIRECT / BRIDGE</Text>
        <View style={styles.sectionRule} />
      </View>

      <View style={styles.connections}>
        <ConnectionCard
          source="openrouter"
          name="OpenRouter"
          short="OR"
          description="Credits, balance and per-key cap"
          secretName="openrouter.apiKey"
          secretLabel="OpenRouter API key"
          secretPlaceholder="sk-or-v1-…"
          enabled={preferences.enabled.openrouter}
          accent="#A99BEF"
          onToggle={(enabled) => setEnabled('openrouter', enabled)}
          onCredentialsChanged={onCredentialsChanged}
        />
        <ConnectionCard
          source="zai"
          name="Z.ai"
          short="Z"
          description="GLM session, weekly and searches"
          secretName="zai.apiKey"
          secretLabel="Z.ai API key"
          secretPlaceholder="Paste API key"
          enabled={preferences.enabled.zai}
          accent={colors.cyan}
          onToggle={(enabled) => setEnabled('zai', enabled)}
          onCredentialsChanged={onCredentialsChanged}
        />
        <ConnectionCard
          source="bridge"
          name="Desktop bridge"
          short="↗"
          description="Any OpenUsage Limits v1 provider"
          secretName="bridge.accessToken"
          secretLabel="Bridge bearer token"
          secretPlaceholder="Paste pairing token"
          enabled={preferences.enabled.bridge}
          accent={colors.signal}
          baseUrl={bridgeUrlDraft}
          onBaseUrlChange={setBridgeUrlDraft}
          onBaseUrlApply={(bridgeBaseUrl) => onChange({ ...preferences, bridgeBaseUrl })}
          onToggle={(enabled) => setEnabled('bridge', enabled)}
          onCredentialsChanged={async (refreshAfterChange) => {
            const bridgeBaseUrl = bridgeUrlDraft.trim();
            const urlChanged = bridgeBaseUrl !== preferences.bridgeBaseUrl;
            onChange({ ...preferences, bridgeBaseUrl });
            await onCredentialsChanged(urlChanged ? true : refreshAfterChange);
          }}
        />
      </View>
      <View style={styles.securityNote}>
        <Ionicons name="shield-outline" size={19} color={colors.signal} />
        <Text style={styles.securityText}>
          Keys are used only for provider requests. PulseQuota has no account, analytics, or sync service.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 130, gap: 22 },
  titleBlock: { marginTop: 10, gap: 8 },
  kicker: { color: colors.signal, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.7 },
  title: { color: colors.paper, fontFamily: fonts.display, fontSize: 42, lineHeight: 43, letterSpacing: -1.1 },
  intro: { color: colors.muted, fontFamily: fonts.body, fontSize: 15, lineHeight: 22, maxWidth: 350 },
  demoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    padding: 17,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  demoCardActive: { backgroundColor: colors.signal, borderColor: colors.signal },
  demoIcon: { width: 43, height: 43, borderRadius: 14, backgroundColor: '#20251F', alignItems: 'center', justifyContent: 'center' },
  demoCopy: { flex: 1 },
  demoTitle: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 15 },
  demoDescription: { color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 17, marginTop: 2 },
  demoState: { color: colors.muted, fontFamily: fonts.mono, fontSize: 10, letterSpacing: 1 },
  demoHint: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: -10, paddingHorizontal: 5 },
  demoHintText: { flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 17 },
  sectionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  sectionLabel: { color: colors.muted, fontFamily: fonts.mono, fontSize: 9, letterSpacing: 1.5 },
  sectionRule: { flex: 1, height: 1, backgroundColor: colors.line },
  connections: { gap: 12 },
  connectionCard: { borderWidth: 1, borderColor: colors.line, borderRadius: 22, padding: 16, backgroundColor: colors.surface },
  connectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sourceMark: { width: 43, height: 43, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  sourceMarkText: { color: colors.ink, fontFamily: fonts.mono, fontSize: 12 },
  connectionIdentity: { flex: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  connectionName: { color: colors.paper, fontFamily: fonts.bodySemibold, fontSize: 15 },
  connectionDescription: { color: colors.muted, fontFamily: fonts.body, fontSize: 11, lineHeight: 16, marginTop: 3 },
  savedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  savedDot: { width: 5, height: 5, borderRadius: 4, backgroundColor: colors.signal },
  savedText: { color: colors.signal, fontFamily: fonts.mono, fontSize: 7, letterSpacing: 0.8 },
  form: { marginTop: 17, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.softLine, gap: 13 },
  field: { gap: 7 },
  fieldLabel: { color: colors.muted, fontFamily: fonts.mono, fontSize: 8, letterSpacing: 1.3 },
  input: { minHeight: 48, borderRadius: 13, borderWidth: 1, borderColor: colors.line, backgroundColor: '#0D100E', color: colors.paper, fontFamily: fonts.mono, fontSize: 12, paddingHorizontal: 13 },
  applyUrlButton: { alignSelf: 'flex-start', minHeight: 38, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: '#34482B', backgroundColor: '#151D12', flexDirection: 'row', alignItems: 'center', gap: 7 },
  applyUrlText: { color: colors.signal, fontFamily: fonts.bodyMedium, fontSize: 11 },
  webNotice: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  webNoticeText: { flex: 1, color: colors.amber, fontFamily: fonts.body, fontSize: 11 },
  notice: { color: colors.muted, fontFamily: fonts.body, fontSize: 11 },
  noticeError: { color: '#D6A69F' },
  formActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  saveButton: { minHeight: 42, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.signal, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  saveButtonText: { color: colors.ink, fontFamily: fonts.bodySemibold, fontSize: 12 },
  buttonDisabled: { opacity: 0.38 },
  removeButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 11 },
  removeText: { color: colors.danger, fontFamily: fonts.bodyMedium, fontSize: 12 },
  securityNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 16, borderRadius: 18, backgroundColor: '#151B12', borderWidth: 1, borderColor: '#293523' },
  securityText: { flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.72 },
});
