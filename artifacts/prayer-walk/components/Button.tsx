import React from 'react';
import {
  Pressable,
  PressableProps,
  StyleSheet,
  Text,
  ViewStyle,
  TextStyle,
  StyleProp,
} from 'react-native';
import { useColors } from '@/hooks/useColors';

interface ButtonProps extends PressableProps {
  label?: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  children?: React.ReactNode;
}

export function Button({
  label,
  variant = 'primary',
  size = 'default',
  style,
  labelStyle,
  children,
  disabled,
  testID,
  accessibilityState,
  ...props
}: ButtonProps) {
  const colors = useColors();

  const getVariantStyle = (): ViewStyle => {
    switch (variant) {
      case 'primary':
        return { backgroundColor: colors.accent };
      case 'secondary':
        return { backgroundColor: colors.card };
      case 'outline':
        return {
          backgroundColor: 'transparent',
          borderWidth: 1,
          borderColor: colors.border,
        };
      case 'ghost':
        return { backgroundColor: 'transparent' };
    }
  };

  const getSizeStyle = (): ViewStyle => {
    switch (size) {
      case 'default':
        return { paddingVertical: 14, paddingHorizontal: 24 };
      case 'sm':
        return { paddingVertical: 8, paddingHorizontal: 16 };
      case 'lg':
        return { paddingVertical: 18, paddingHorizontal: 32 };
      case 'icon':
        return { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' };
    }
  };

  const getLabelStyle = (): TextStyle => {
    switch (variant) {
      case 'primary':
        return { color: colors.primaryForeground, fontWeight: '600' };
      case 'secondary':
        return { color: colors.foreground, fontWeight: '500' };
      case 'outline':
      case 'ghost':
        return { color: colors.foreground, fontWeight: '500' };
    }
  };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ ...accessibilityState, disabled: !!disabled }}
      style={({ pressed }) => [
        styles.base,
        getVariantStyle(),
        getSizeStyle(),
        { borderRadius: colors.radius.button },
        disabled && { opacity: 0.5 },
        pressed && !disabled && { opacity: 0.8 },
        style,
      ]}
      disabled={disabled}
      {...props}
    >
      {label ? <Text style={[styles.label, getLabelStyle(), labelStyle]}>{label}</Text> : children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
});
