import React from 'react';
import { View, StyleSheet, Pressable, ViewProps, StyleProp, ViewStyle } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { Text } from './Text';

interface PillProps extends ViewProps {
  label: string;
  onPress?: () => void;
  isActive?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Pill({ label, onPress, isActive, icon, style, ...props }: PillProps) {
  const colors = useColors();

  const content = (
    <View
      style={[
        styles.container,
        {
          backgroundColor: isActive ? colors.accent : colors.secondary,
          borderRadius: colors.radius.full,
        },
        style,
      ]}
      {...props}
    >
      {icon}
      <Text
        variant="bodySm"
        weight="medium"
        style={{ color: isActive ? colors.primaryForeground : colors.foreground }}
      >
        {label}
      </Text>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={isActive === undefined ? undefined : { selected: isActive }}
      >
        {({ pressed }) => (
          <View style={[pressed && { opacity: 0.8 }]}>{content}</View>
        )}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    gap: 6,
  },
});
