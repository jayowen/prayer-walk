import React, { useState, useRef, useEffect } from 'react';
import {
  StyleSheet,
  View,
  FlatList,
  Dimensions,
  Platform,
  Pressable,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import { PRAYER_PROMPTS, PROMPT_THEMES } from '@/lib/prompts';
import { GUIDE } from '@/lib/guide-content';
import { hasRecording, useReadAloud } from '@/lib/use-read-aloud';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { Pill } from '@/components/Pill';

const { width: screenWidth } = Dimensions.get('window');

export default function WalkPromptsScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [selectedThemes, setSelectedThemes] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const { isSpeaking, speak, stop } = useReadAloud();
  const flatListRef = useRef<FlatList>(null);

  const filteredPrompts = selectedThemes.length > 0
    ? PRAYER_PROMPTS.filter((p) => selectedThemes.includes(p.theme))
    : PRAYER_PROMPTS;

  useEffect(() => {
    // Reset to index 0 on filter change
    setCurrentIndex(0);
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    stop();
  }, [selectedThemes, stop]);

  const toggleTheme = (theme: string) => {
    if (selectedThemes.includes(theme)) {
      setSelectedThemes(selectedThemes.filter((t) => t !== theme));
    } else {
      setSelectedThemes([...selectedThemes, theme]);
    }
  };

  const handleSpeak = () => {
    if (isSpeaking) {
      stop();
      return;
    }
    const prompt = filteredPrompts[currentIndex];
    if (!prompt) return;
    speak('prompt', prompt.id);
  };

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const idx = Math.round(offsetX / screenWidth);
    if (idx !== currentIndex) {
      setCurrentIndex(idx);
      stop();
    }
  };

  const goNext = () => {
    if (currentIndex < filteredPrompts.length - 1) {
      flatListRef.current?.scrollToIndex({ index: currentIndex + 1, animated: true });
    }
  };

  const goPrev = () => {
    if (currentIndex > 0) {
      flatListRef.current?.scrollToIndex({ index: currentIndex - 1, animated: true });
    }
  };

  const goldAccent = '#C9A87C';

  return (
    <LinearGradient colors={['#1A1520', '#110E18', '#0A080E']} style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Button variant="ghost" size="icon" onPress={() => router.back()} accessibilityLabel="Close">
          <Feather name="x" size={24} color={goldAccent} />
        </Button>
        <Text variant="caption" style={{ color: goldAccent, letterSpacing: 2 }}>
          {currentIndex + 1} OF {filteredPrompts.length}
        </Text>
        {hasRecording('prompt', filteredPrompts[currentIndex]?.id) ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={handleSpeak}
            testID="speak-button-main"
            accessibilityLabel={isSpeaking ? "Stop reading" : "Read prompt"}
          >
            <Feather name={isSpeaking ? "square" : "volume-2"} size={24} color={goldAccent} />
          </Button>
        ) : (
          // Keeps the counter centered when this prompt has no recording.
          <View style={{ width: 44 }} />
        )}
      </View>

      <View style={styles.filtersWrapper}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
          data={PROMPT_THEMES}
          keyExtractor={(t) => t}
          renderItem={({ item }) => {
            const isActive = selectedThemes.includes(item);
            return (
              <Pill
                label={item}
                isActive={isActive}
                onPress={() => toggleTheme(item)}
                style={{
                  backgroundColor: isActive ? goldAccent : 'transparent',
                  borderWidth: 1,
                  borderColor: isActive ? goldAccent : 'rgba(201, 168, 124, 0.3)',
                }}
              />
            );
          }}
          ListHeaderComponent={
            <Pill
              label="All"
              isActive={selectedThemes.length === 0}
              onPress={() => setSelectedThemes([])}
              style={{
                backgroundColor: selectedThemes.length === 0 ? goldAccent : 'transparent',
                borderWidth: 1,
                borderColor: selectedThemes.length === 0 ? goldAccent : 'rgba(201, 168, 124, 0.3)',
              }}
            />
          }
        />
      </View>

      <Text variant="bodySm" style={styles.whatToPray}>
        {GUIDE.whatToPray}
      </Text>

      <FlatList
        ref={flatListRef}
        data={filteredPrompts}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        snapToInterval={screenWidth}
        decelerationRate="fast"
        onMomentumScrollEnd={onScroll}
        getItemLayout={(_, index) => ({ length: screenWidth, offset: screenWidth * index, index })}
        renderItem={({ item }) => (
          <View style={[styles.cardWrapper, { width: screenWidth }]}>
            <View style={styles.cardInner}>
              <View style={[styles.themeChip, { borderColor: goldAccent }]}>
                <Text variant="caption" style={{ color: goldAccent, letterSpacing: 2 }}>{item.theme.toUpperCase()}</Text>
              </View>
              
              <Text variant="h1" style={{ color: '#F9F7F4', marginBottom: 24, fontSize: 36, lineHeight: 44 }}>
                {item.title}
              </Text>
              
              <Text variant="body" style={{ color: 'rgba(249, 247, 244, 0.8)', fontSize: 18, lineHeight: 28, marginBottom: 40 }}>
                {item.body}
              </Text>

              {item.scripture && (
                <View style={styles.scriptureBox}>
                  <View style={[styles.hairline, { backgroundColor: 'rgba(201, 168, 124, 0.3)' }]} />
                  <Text variant="body" style={{ color: goldAccent, fontSize: 16, fontStyle: 'italic', lineHeight: 26, marginVertical: 16 }}>
                    "{item.scripture}"
                  </Text>
                  <Text variant="caption" style={{ color: 'rgba(201, 168, 124, 0.8)', letterSpacing: 1 }}>
                    {item.scriptureRef?.toUpperCase()}
                  </Text>
                  <View style={[styles.hairline, { backgroundColor: 'rgba(201, 168, 124, 0.3)', marginTop: 16 }]} />
                </View>
              )}
            </View>
          </View>
        )}
      />

      <View style={styles.footerControls}>
        <Button
          variant="ghost"
          size="icon"
          onPress={goPrev}
          disabled={currentIndex === 0}
          testID="prompts-prev"
          accessibilityRole="button"
          accessibilityLabel="Previous prompt"
          style={[{ borderRadius: colors.radius.full }, currentIndex === 0 && { opacity: 0.3 }]}
        >
          <Feather name="chevron-left" size={32} color={goldAccent} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onPress={goNext}
          disabled={currentIndex === filteredPrompts.length - 1}
          testID="prompts-next"
          accessibilityRole="button"
          accessibilityLabel="Next prompt"
          style={[{ borderRadius: colors.radius.full }, currentIndex === filteredPrompts.length - 1 && { opacity: 0.3 }]}
        >
          <Feather name="chevron-right" size={32} color={goldAccent} />
        </Button>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  filtersWrapper: {
    marginBottom: 16,
  },
  whatToPray: {
    color: 'rgba(249, 247, 244, 0.8)',
    paddingHorizontal: 32,
  },
  filters: {
    paddingHorizontal: 24,
    gap: 8,
  },
  cardWrapper: {
    flex: 1,
    paddingHorizontal: 32,
  },
  cardInner: {
    flex: 1,
    justifyContent: 'center',
    paddingBottom: 80, // room for footer controls
  },
  themeChip: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 24,
  },
  scriptureBox: {
    marginTop: 'auto',
  },
  hairline: {
    height: 1,
    width: '100%',
  },
  footerControls: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 40 : 24,
    left: 32,
    right: 32,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
